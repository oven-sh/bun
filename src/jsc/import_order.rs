use core::cmp::Reverse;
use std::collections::BinaryHeap;

use bun_collections::{HashMap, StringHashMap};
use bun_core::String;
use bun_ptr::Unique;

use crate::runtime_transpiler_store::{HeldCommonJSFile, TranspilerJob};

/// The files that `import` statements have asked for and that are being transpiled, in the order in which the statements stand.
///
/// A CommonJS file runs as soon as the module loader gets its text, and the files are transpiled on several threads. So a CommonJS file is
/// held back until everything that stands before it has been handed to the loader: `import "./a.cjs"; import "./b.cjs"` runs a first.
///
/// What several `import()` calls lead to has its place below the first of them, like in Node.js. The others wait for it there, but not for what
/// stands behind it below the first one.
///
/// A `Bun.ModuleGraph` loads its own instance of a file, so nothing in one graph waits for another graph.
#[derive(Default)]
pub(crate) struct ImportOrder {
    /// What has happened since `modules` was last brought up to date. Only a CommonJS file needs that.
    events: Vec<Event>,
    modules: Vec<ImportedModule>,
    /// Those of the global object's loader.
    by_key: StringHashMap<ModuleIndex>,
    by_key_in_graphs: HashMap<GraphID, StringHashMap<ModuleIndex>>,
    by_job: Vec<ModuleIndex>,
    /// The modules that no `import` statement in `modules` asked for, with what stands below them.
    roots: Vec<Root>,
    /// Those whose ways can go on.
    movable: Vec<RootIndex>,
    /// What is held and has nothing unfinished before it.
    ready_jobs: Ready,
    ready_files: Ready,
    jobs: usize,
    unfinished: usize,
    may_go_on: bool,
    held: usize,
    /// ES modules whose text the loader had at once. Their `import` statements are yet to be heard of.
    fetched: Vec<JobNumber>,
    file_to_hold: Option<ModuleIndex>,
}

pub(crate) enum Held {
    Job(Unique<TranspilerJob>),
    /// The loader had its text at once.
    File(HeldCommonJSFile),
}

enum Event {
    Asked {
        graph: GraphID,
        key: String,
        importer: Option<String>,
    },
    AskedAgain {
        graph: GraphID,
        key: String,
        importer: String,
    },
    AskedOfPlugin {
        graph: GraphID,
        key: String,
        importer: String,
    },
    Finished(JobNumber),
}

/// The identifier of a `Bun.ModuleGraph`'s context. 0 is the global object's loader.
#[repr(transparent)]
#[derive(Clone, Copy, Default, PartialEq, Eq, Hash)]
pub(crate) struct GraphID(u32);

impl GraphID {
    const GLOBAL: Self = Self(0);
}

#[derive(Clone, Copy)]
pub(crate) struct JobNumber(usize);

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct ModuleIndex(usize);

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct RootIndex(usize);

/// The first root comes first. What has moved to an earlier root since, or is taken, is passed by.
type Ready = BinaryHeap<Reverse<(RootIndex, ModuleIndex)>>;

/// The way through the modules below a root, in the order of the `import` statements, as far as everything is finished.
struct Root {
    module: ModuleIndex,
    /// Each module on the way to where it stops. It begins anew if a module that a way has left behind asks for more.
    way: Vec<Step>,
    /// The modules that it has come to, numbered in that order.
    reached: HashMap<ModuleIndex, usize>,
    /// Those that it has left behind and that lead back to a module on the way: they are through together with that one.
    open: Vec<ModuleIndex>,
}

struct Step {
    module: ModuleIndex,
    /// Its number in `reached`.
    number: usize,
    /// Which of its imports is next.
    place: usize,
    /// The lowest number that something below it leads back to, or its own.
    leads_back_to: usize,
    /// Where the modules below it begin in `open`.
    open: usize,
}

struct ImportedModule {
    /// The first one that leads to it.
    root: RootIndex,
    /// What its `import` statements ask for.
    imports: Vec<ModuleIndex>,
    state: ImportState,
    /// The root whose way goes through what stands below it. The ways of later ones wait here until it is through.
    walked_by: Option<RootIndex>,
    /// The roots whose ways stop here.
    waiting: Vec<RootIndex>,
    is_imported: bool,
    /// It counts as finished, though its `import` statements are yet to be heard of.
    awaits_plugin: bool,
    /// A way has left it behind, with all of its imports.
    is_left: bool,
    /// It has finished, with everything that stands below it.
    is_through: bool,
}

enum ImportState {
    Transpiling,
    Held(Held),
    Finished,
}

impl ImportOrder {
    /// `importer` is the module with the `import` statement.
    pub(crate) fn add(
        &mut self,
        graph: GraphID,
        key: String,
        importer: Option<String>,
    ) -> JobNumber {
        let number = JobNumber(self.jobs);
        self.jobs += 1;
        self.unfinished += 1;
        self.may_go_on = false;
        self.events.push(Event::Asked {
            graph,
            key,
            importer,
        });
        number
    }

    /// Another `import` statement asked for a module.
    pub(crate) fn add_importer(&mut self, graph: GraphID, key: &String, importer: &String) {
        if self.unfinished > 0 || self.may_go_on {
            let (key, importer) = (key.clone(), importer.clone());
            self.events.push(Event::AskedAgain {
                graph,
                key,
                importer,
            });
        }
    }

    /// A plugin answers for `key` later. What that imports waits for what stands before it.
    /// Nothing waits for the plugin, which may itself be waiting for a file that stands behind `key`.
    pub(crate) fn add_pending(&mut self, graph: GraphID, key: String, importer: String) {
        if self.unfinished > 0 || self.may_go_on {
            self.events.push(Event::AskedOfPlugin {
                graph,
                key,
                importer,
            });
        }
    }

    /// Gives `job` back if its result can go to the module loader now. Otherwise `take_next` does, later.
    pub(crate) fn admit(&mut self, job: Unique<TranspilerJob>) -> Option<Unique<TranspilerJob>> {
        let number = job.import;
        if job.is_commonjs() {
            self.update();
            let index = self.by_job[number.0];
            if !self.is_first(index) {
                self.hold(index, Held::Job(job));
                return None;
            }
        }
        if job.is_commonjs() || self.unfinished > 1 {
            self.finish(number);
        } else {
            // It is the last one, but asks for what it imports only after this.
            self.unfinished = 0;
            self.may_go_on = true;
            self.events.push(Event::Finished(number));
        }
        Some(job)
    }

    /// The last module has been handed to the loader. `forget_finished` is to be called when it has asked for what it imports.
    pub(crate) fn may_go_on(&self) -> bool {
        self.may_go_on && self.unfinished == 0
    }

    pub(crate) fn forget_finished(&mut self) {
        if self.unfinished == 0 {
            self.clear();
        }
    }

    /// Whether it is the first since `finish_fetched`.
    pub(crate) fn add_fetched(&mut self, graph: GraphID, key: String, importer: String) -> bool {
        let number = self.add(graph, key, Some(importer));
        self.fetched.push(number);
        self.fetched.len() == 1
    }

    /// The modules that `fetched` lists have asked for what they import.
    pub(crate) fn finish_fetched(&mut self) {
        for number in core::mem::take(&mut self.fetched) {
            self.finish(number);
        }
    }

    /// A CommonJS file whose text the loader had at once. If it has to wait, `hold_file` is next.
    pub(crate) fn add_file(&mut self, graph: GraphID, key: String, importer: String) -> bool {
        let number = self.add(graph, key, Some(importer));
        self.update();
        let index = self.by_job[number.0];
        let waits = !self.is_first(index);
        if waits {
            self.file_to_hold = Some(index);
        } else {
            self.finish(number);
        }
        waits
    }

    pub(crate) fn hold_file(&mut self, file: HeldCommonJSFile) {
        if let Some(index) = self.file_to_hold.take() {
            self.hold(index, Held::File(file));
        }
    }

    fn hold(&mut self, index: ModuleIndex, held: Held) {
        self.modules[index.0].state = ImportState::Held(held);
        self.held += 1;
    }

    fn finish(&mut self, number: JobNumber) {
        self.unfinished -= 1;
        if self.unfinished == 0 {
            self.clear();
        } else {
            self.events.push(Event::Finished(number));
        }
    }

    pub(crate) fn has_held(&self) -> bool {
        self.held > 0
    }

    /// What was held and that nothing unfinished stands before anymore.
    pub(crate) fn take_next(&mut self) -> Option<Held> {
        self.find_ready();
        // `Reverse`: the first one is the greatest.
        let &Reverse((_, index)) = self.ready_jobs.peek().max(self.ready_files.peek())?;
        self.take_ready(index)
    }

    pub(crate) fn take_next_file(&mut self) -> Option<HeldCommonJSFile> {
        self.find_ready();
        let &Reverse((_, index)) = self.ready_files.peek()?;
        match self.take_ready(index)? {
            Held::File(file) => Some(file),
            Held::Job(_) => unreachable!(),
        }
    }

    fn find_ready(&mut self) {
        if self.held == 0 {
            return;
        }
        self.update();
        let modules = &self.modules;
        let is_ready = |&Reverse((root, index)): &Reverse<(RootIndex, ModuleIndex)>| {
            let module: &ImportedModule = &modules[index.0];
            module.root == root && matches!(module.state, ImportState::Held(_))
        };
        for ready in [&mut self.ready_jobs, &mut self.ready_files] {
            while ready.peek().is_some_and(|it| !is_ready(it)) {
                ready.pop();
            }
        }
    }

    fn take_ready(&mut self, index: ModuleIndex) -> Option<Held> {
        let held = self.take_held(index)?;
        if let Held::File(_) = held {
            self.set_finished(index);
            self.unfinished -= 1;
            if self.unfinished == 0 {
                self.clear();
            }
        }
        Some(held)
    }

    /// VM teardown: everything that is held.
    pub(crate) fn take_any(&mut self) -> Option<Held> {
        (0..self.modules.len()).find_map(|index| self.take_held(ModuleIndex(index)))
    }

    fn clear(&mut self) {
        debug_assert_eq!(self.held, 0);
        self.events.clear();
        self.modules.clear();
        self.by_key.clear();
        self.by_key_in_graphs.clear();
        self.by_job.clear();
        self.roots.clear();
        self.movable.clear();
        self.ready_jobs.clear();
        self.ready_files.clear();
        self.jobs = 0;
        self.may_go_on = false;
    }

    fn update(&mut self) {
        for event in core::mem::take(&mut self.events) {
            match event {
                Event::Asked {
                    graph,
                    key,
                    importer,
                } => {
                    let importer =
                        importer.map(|it| self.module_named(graph, it.to_utf8().slice()));
                    let key = key.to_utf8();
                    let index = self.push(graph, key.slice(), importer, ImportState::Transpiling);
                    self.by_job.push(index);
                }
                Event::AskedAgain {
                    graph,
                    key,
                    importer,
                } => {
                    let (key, importer) = (key.to_utf8(), importer.to_utf8());
                    if let Some(index) = self.find(graph, key.slice()) {
                        let importer = self.module_named(graph, importer.slice());
                        self.add_import(importer, index);
                    }
                }
                Event::AskedOfPlugin {
                    graph,
                    key,
                    importer,
                } => {
                    let importer = Some(self.module_named(graph, importer.to_utf8().slice()));
                    let key = key.to_utf8();
                    let index = self.push(graph, key.slice(), importer, ImportState::Finished);
                    self.modules[index.0].awaits_plugin = true;
                }
                Event::Finished(number) => {
                    self.set_finished(self.by_job[number.0]);
                }
            }
        }
        while let Some(root) = self.movable.pop() {
            self.go_on(root);
        }
    }

    fn set_finished(&mut self, index: ModuleIndex) {
        let module = &mut self.modules[index.0];
        module.state = ImportState::Finished;
        self.movable.append(&mut module.waiting);
    }

    fn find(&self, graph: GraphID, key: &[u8]) -> Option<ModuleIndex> {
        let by_key = if graph == GraphID::GLOBAL {
            &self.by_key
        } else {
            self.by_key_in_graphs.get(&graph)?
        };
        by_key.get(key).copied()
    }

    fn module_named(&mut self, graph: GraphID, key: &[u8]) -> ModuleIndex {
        if let Some(index) = self.find(graph, key) {
            let module = &mut self.modules[index.0];
            // Nothing stands before it anymore. As a root, it does not make every way begin anew.
            let was_passed = core::mem::take(&mut module.awaits_plugin) && module.is_left;
            if !was_passed {
                return index;
            }
        }
        self.push(graph, key, None, ImportState::Finished)
    }

    fn push(
        &mut self,
        graph: GraphID,
        key: &[u8],
        importer: Option<ModuleIndex>,
        state: ImportState,
    ) -> ModuleIndex {
        let index = ModuleIndex(self.modules.len());
        let root = match importer {
            Some(importer) => self.modules[importer.0].root,
            None => {
                self.roots.push(Root {
                    module: index,
                    way: Vec::new(),
                    reached: HashMap::new(),
                    open: Vec::new(),
                });
                let root = RootIndex(self.roots.len() - 1);
                self.movable.push(root);
                root
            }
        };
        self.modules.push(ImportedModule {
            root,
            imports: Vec::new(),
            state,
            walked_by: None,
            waiting: Vec::new(),
            is_imported: false,
            awaits_plugin: false,
            is_left: false,
            is_through: false,
        });
        let by_key = if graph == GraphID::GLOBAL {
            &mut self.by_key
        } else {
            self.by_key_in_graphs.entry(graph).or_default()
        };
        by_key.put(key, index);
        if let Some(importer) = importer {
            self.add_import(importer, index);
        }
        index
    }

    fn add_import(&mut self, importer: ModuleIndex, index: ModuleIndex) {
        self.modules[index.0].is_imported = true;
        let is_through = self.modules[index.0].is_through;
        let module = &mut self.modules[importer.0];
        let place = module.imports.len();
        module.imports.push(index);
        let root = module.root;
        if module.is_left && !is_through {
            if module.is_imported {
                self.begin_ways_anew();
            } else {
                // Only the way that begins here has come to it, and that one is through.
                module.is_left = false;
                module.is_through = false;
                self.roots[root.0].go_to(importer, place);
                self.movable.push(root);
            }
        }
        let mut below = vec![index];
        while let Some(index) = below.pop() {
            let module = &mut self.modules[index.0];
            if module.root.0 > root.0 {
                module.root = root;
                below.extend_from_slice(&module.imports);
            }
        }
    }

    fn begin_ways_anew(&mut self) {
        self.ready_jobs.clear();
        self.ready_files.clear();
        self.movable.clear();
        for (index, root) in self.roots.iter_mut().enumerate() {
            root.way.clear();
            root.reached.clear();
            root.open.clear();
            self.movable.push(RootIndex(index));
        }
        for module in &mut self.modules {
            module.walked_by = None;
            module.waiting.clear();
            module.is_left = false;
            module.is_through = false;
        }
    }

    fn take_held(&mut self, index: ModuleIndex) -> Option<Held> {
        let state = &mut self.modules[index.0].state;
        match core::mem::replace(state, ImportState::Transpiling) {
            ImportState::Held(held) => {
                self.held -= 1;
                Some(held)
            }
            other => {
                *state = other;
                None
            }
        }
    }

    /// Nothing unfinished stands before it.
    fn is_first(&self, index: ModuleIndex) -> bool {
        let root = &self.roots[self.modules[index.0].root.0];
        root.way.last().is_some_and(|step| step.module == index)
    }

    /// Goes on from where the way stopped the last time. Whatever lies before that has finished, and has asked for all that it imports.
    fn go_on(&mut self, root_index: RootIndex) {
        let root = &mut self.roots[root_index.0];
        if root.way.is_empty() {
            root.go_to(root.module, 0);
        }
        while let Some(step) = root.way.last_mut() {
            let module = &mut self.modules[step.module.0];
            if module.is_through {
                root.open.truncate(step.open);
                root.way.pop();
                continue;
            }
            let is_finished = matches!(module.state, ImportState::Finished);
            if !is_finished || module.walked_by.is_some_and(|it| it.0 < root_index.0) {
                module.waiting.push(root_index);
                let place = Reverse((root_index, step.module));
                match module.state {
                    ImportState::Held(Held::Job(_)) => self.ready_jobs.push(place),
                    ImportState::Held(Held::File(_)) => self.ready_files.push(place),
                    _ => {}
                }
                return;
            }
            module.walked_by = Some(root_index);
            if let Some(&next) = module.imports.get(step.place) {
                step.place += 1;
                if self.modules[next.0].is_through {
                    continue;
                }
                if let Some(&number) = root.reached.get(&next) {
                    step.leads_back_to = step.leads_back_to.min(number);
                } else {
                    root.go_to(next, 0);
                }
                continue;
            }
            module.is_left = true;
            let (index, leads_back_to, open) = (step.module, step.leads_back_to, step.open);
            let leads_back = leads_back_to < step.number;
            root.way.pop();
            if let Some(importer) = root.way.last_mut()
                && leads_back
            {
                importer.leads_back_to = importer.leads_back_to.min(leads_back_to);
                root.open.push(index);
                continue;
            }
            for index in root.open.drain(open..).chain([index]) {
                let module = &mut self.modules[index.0];
                module.is_through = true;
                self.movable.append(&mut module.waiting);
            }
        }
        root.reached = HashMap::new();
    }
}

impl Root {
    fn go_to(&mut self, module: ModuleIndex, place: usize) {
        let number = self.reached.len();
        self.reached.put(module, number);
        self.way.push(Step {
            module,
            number,
            place,
            leads_back_to: number,
            open: self.open.len(),
        });
    }
}
