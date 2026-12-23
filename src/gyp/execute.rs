//! Runs the commands whose outputs are missing or stale.

use core::cmp::Reverse;
use std::collections::BinaryHeap;

use bstr::BStr;
use bun_core::strings;
use bun_paths::{Path, SEP};
use bun_threading::{Condvar, Guarded};

use crate::error::{Error, Result, check_limits, gyp_error, spend, unsupported};
use crate::generator::Step;
use crate::host::{self, Exit, Host, join_path};
use crate::value::{Map, unique};

/// Paths are relative to `build/`. As in make, two spellings of a path are two files.
pub(crate) struct Edge {
    pub(crate) label: Vec<u8>,
    pub(crate) command: Vec<u8>,
    pub(crate) step: Step,
    /// Not empty.
    pub(crate) outputs: Vec<Vec<u8>>,
    pub(crate) inputs: Vec<Vec<u8>>,
    /// Have to exist first, but do not make the outputs stale.
    pub(crate) order_only: Vec<Vec<u8>>,
}

impl Edge {
    pub(crate) fn within_limits(self) -> Result<Self> {
        let paths = [&self.outputs, &self.inputs, &self.order_only];
        let paths = paths.into_iter().flatten();
        spend(paths.map(|path| size_of_val(path) + path.len()).sum());
        spend(self.label.len() + self.command.len());
        check_limits().map(|()| self)
    }
}

#[derive(Default)]
pub(crate) struct Graph {
    pub(crate) edges: Vec<Edge>,
    pub(crate) goals: Map<Vec<u8>, Vec<Vec<u8>>>,
}

/// A .gyp file that is named in two ways has its targets twice. Otherwise, make mixes the two rules, and
/// MSBuild runs both.
pub(crate) fn refuse_conflicting_rules(edges: &[Edge]) -> Result<()> {
    let mut commands: Map<&[u8], &[u8]> = Map::default();
    for edge in edges {
        for output in &edge.outputs {
            if *commands.entry(output).or_insert(&edge.command) != edge.command {
                return Err(unsupported!("more than one rule for {}", BStr::new(output)));
            }
        }
    }
    Ok(())
}

#[derive(Clone, Copy)]
pub(crate) struct Jobs {
    pub(crate) count: usize,
    #[cfg(windows)]
    pub(crate) targets_take_turns: bool,
}

impl Jobs {
    pub(crate) fn at_most(count: usize) -> Self {
        Self {
            count,
            #[cfg(windows)]
            targets_take_turns: false,
        }
    }
}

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

struct Schedule {
    /// Positions in `Build::order`.
    ready: BinaryHeap<Reverse<usize>>,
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

#[derive(Clone, Copy)]
enum Visit {
    NotYet,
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
        visits: &mut [Visit],
    ) -> Result<Vec<usize>> {
        check_limits()?;
        let mut found = Vec::new();
        for path in paths {
            let Some(&index) = self.producers.get(&path[..]) else {
                continue;
            };
            match visits[index] {
                // make drops a circular dependency too.
                Visit::InProgress => {}
                Visit::At(position) => found.push(position),
                Visit::NotYet => {
                    visits[index] = Visit::InProgress;
                    let edge = &edges[index];
                    let mut needs = edge.inputs.iter().chain(&edge.order_only);
                    let prerequisites = self.visit(edges, &mut needs, visits)?;
                    let position = self.order.len();
                    self.order.push((edge, Vec::new()));
                    let schedule = self.schedule.get_mut();
                    schedule.waiting_for.push(prerequisites.len());
                    schedule
                        .ready
                        .extend(prerequisites.is_empty().then_some(Reverse(position)));
                    for prerequisite in prerequisites {
                        self.order[prerequisite].1.push(position);
                    }
                    visits[index] = Visit::At(position);
                    found.push(position);
                }
            }
        }
        Ok(unique(found))
    }

    #[cfg(windows)]
    fn wait_for_earlier_targets(&mut self) {
        let schedule = self.schedule.get_mut();
        let mut last_of_previous = None;
        for position in 1..self.order.len() {
            let [previous, step] = [position - 1, position].map(|it| &self.order[it].0.step);
            if !step.has_target_of(previous) {
                last_of_previous = Some(position - 1);
            }
            if let Some(last) = last_of_previous {
                self.order[last].1.push(position);
                schedule.waiting_for[position] += 1;
            }
        }
        (schedule.ready).retain(|Reverse(position)| schedule.waiting_for[*position] == 0);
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
        let package = [&self.host.cwd[..], &[SEP]].concat();
        let mut from = if path.starts_with(&package) {
            package.len()
        } else {
            bun_paths::root(path).len().max(1)
        };
        while let Some(slash) = strings::index_of_char_pos(path, SEP, from) {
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
        if let Some(missing) = self.missing_from(&edge.inputs)
            && edge.step.needs_its_inputs()
        {
            let output = BStr::new(output);
            return Err(gyp_error!(
                "No rule to make target '{missing}', needed by '{output}'"
            ));
        }
        host::remove_file(&record_path)?;
        for path in edge.step.writes_into_parents_of(&edge.outputs) {
            self.make_parents(path)?;
        }
        let shown = if self.verbose {
            BStr::new(&edge.command)
        } else {
            label
        };

        let _slot = Slot::take(self.jobs);
        self.host.print_stdout(format_args!("  {shown}"));
        let (exit, discovered) = edge.run(self.host, &self.directory, &record_path)?;
        if exit != Exit::Code(0) {
            return Err(gyp_error!("{label} failed with {exit}"));
        }
        record.extend(discovered.join(&0));
        Ok(host::write_file(&record_path, &record)?)
    }

    fn work(&self) {
        let mut schedule = self.schedule.lock();
        while schedule.failure.is_none() {
            let Some(Reverse(position)) = schedule.ready.pop() else {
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
                    schedule.ready.push(Reverse(dependent));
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
    jobs: Jobs,
) -> Result<()> {
    let directory = host.path(b"build");
    let producers = (graph.edges.iter().enumerate())
        .flat_map(|(index, edge)| edge.outputs.iter().map(move |output| (&output[..], index)));
    let mut build = Build {
        host,
        records: Path::from_parts(&[&directory, build_type, b".deps"]),
        directory,
        jobs: jobs.count,
        verbose: host.non_empty_env(b"V").is_some(),
        producers: producers.collect(),
        order: Vec::new(),
        schedule: Guarded::new(Schedule {
            ready: BinaryHeap::new(),
            waiting_for: Vec::new(),
            running: 0,
            failure: None,
        }),
        schedule_changed: Condvar::new(),
    };
    build.make_parents(&[build_type, &[SEP], b".deps", &[SEP]].concat())?;

    let mut wanted = Vec::new();
    for goal in requested {
        let paths =
            (graph.goals.get(goal)).map_or_else(|| core::slice::from_ref(goal), Vec::as_slice);
        if let Some(unknown) = build.missing_from(paths) {
            return Err(gyp_error!("No rule to make target '{unknown}'"));
        }
        wanted.extend(paths);
    }
    let mut visits = vec![Visit::NotYet; graph.edges.len()];
    build.visit(&graph.edges, &mut wanted.into_iter(), &mut visits)?;
    #[cfg(windows)]
    if jobs.targets_take_turns {
        build.wait_for_earlier_targets();
    }

    std::thread::scope(|scope| {
        for _ in 1..jobs.count.min(build.order.len()) {
            let worker = std::thread::Builder::new().stack_size(crate::STACK_SIZE);
            let spawned = worker.spawn_scoped(scope, || {
                bun_core::output::Source::configure_named_thread(bun_core::zstr!("node-gyp job"));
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
