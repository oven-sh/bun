use bun_collections::StringHashMap;
use bun_core::String;
use bun_ptr::Unique;

use crate::runtime_transpiler_store::{HeldCommonJSFile, TranspilerJob};

/// The files that `import` statements have asked for and that are being transpiled, in the order in which the statements stand.
///
/// A CommonJS file runs as soon as the module loader gets its text, and the files are transpiled on several threads. So a CommonJS file is
/// held back until everything that stands before it has been handed to the loader: `import "./a.cjs"; import "./b.cjs"` runs a first.
#[derive(Default)]
pub(crate) struct ImportOrder {
    /// What has happened since `modules` was last brought up to date. Only a CommonJS file needs that.
    events: Vec<Event>,
    modules: Vec<ImportedModule>,
    by_key: StringHashMap<ModuleIndex>,
    by_job: Vec<ModuleIndex>,
    /// The modules that no `import` statement in `modules` asked for, with what stands below them. They don't wait for each other.
    roots: Vec<Root>,
    jobs: usize,
    unfinished: usize,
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
        key: String,
        importer: Option<String>,
    },
    AskedAgain {
        key: String,
        importer: String,
    },
    Finished(JobNumber),
}

#[derive(Clone, Copy)]
pub(crate) struct JobNumber(usize);

#[derive(Clone, Copy, PartialEq, Eq)]
struct ModuleIndex(usize);

#[derive(Clone, Copy, PartialEq, Eq)]
struct RootIndex(usize);

/// The way through the modules below a root, in the order of the `import` statements, as far as everything is finished.
struct Root {
    module: ModuleIndex,
    /// Each module on the way to where it stops, and which of its imports is next.
    way: Vec<(ModuleIndex, usize)>,
    /// Counts the ways. One begins anew if a module that it has left behind asks for more.
    number: u32,
    /// Everything has finished.
    is_through: bool,
}

struct ImportedModule {
    root: RootIndex,
    /// What its `import` statements ask for.
    imports: Vec<ModuleIndex>,
    state: ImportState,
    /// The last way that came here.
    reached_by: u32,
    /// The last way that has left it behind, with all of its imports.
    left_by: u32,
}

enum ImportState {
    Transpiling,
    Held(Held),
    Finished,
}

impl ImportOrder {
    /// `importer` is the module with the `import` statement.
    pub(crate) fn add(&mut self, key: String, importer: Option<String>) -> JobNumber {
        let number = JobNumber(self.jobs);
        self.jobs += 1;
        self.unfinished += 1;
        self.events.push(Event::Asked { key, importer });
        number
    }

    /// Another `import` statement asked for a module.
    pub(crate) fn add_importer(&mut self, key: &String, importer: &String) {
        if self.unfinished > 0 {
            let (key, importer) = (key.clone(), importer.clone());
            self.events.push(Event::AskedAgain { key, importer });
        }
    }

    /// Gives `job` back if its result can go to the module loader now. Otherwise `take_next` does, later.
    pub(crate) fn admit(&mut self, job: Unique<TranspilerJob>) -> Option<Unique<TranspilerJob>> {
        let Some(number) = job.import else {
            return Some(job);
        };
        if job.is_commonjs() {
            self.update();
            let index = self.by_job[number.0];
            if !self.is_first(index) {
                self.hold(index, Held::Job(job));
                return None;
            }
        }
        self.finish(number);
        Some(job)
    }

    /// Whether it is the first since `finish_fetched`.
    pub(crate) fn add_fetched(&mut self, key: String, importer: String) -> bool {
        let number = self.add(key, Some(importer));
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
    pub(crate) fn add_file(&mut self, key: String, importer: String) -> bool {
        let number = self.add(key, Some(importer));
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

    /// A job that was held and that nothing unfinished stands before anymore.
    pub(crate) fn take_next(&mut self) -> Option<Held> {
        self.take_next_if(|_| true)
    }

    pub(crate) fn take_next_file(&mut self) -> Option<HeldCommonJSFile> {
        match self.take_next_if(|held| matches!(held, Held::File(_)))? {
            Held::File(file) => Some(file),
            Held::Job(_) => unreachable!(),
        }
    }

    fn take_next_if(&mut self, is_wanted: impl Fn(&Held) -> bool) -> Option<Held> {
        if self.held == 0 {
            return None;
        }
        self.update();
        for root in 0..self.roots.len() {
            let Some(index) = self.first_unfinished(RootIndex(root)) else {
                continue;
            };
            match &self.modules[index.0].state {
                ImportState::Held(held) if is_wanted(held) => {}
                _ => continue,
            }
            let held = self.take_held(index)?;
            if let Held::File(_) = held {
                self.modules[index.0].state = ImportState::Finished;
                self.unfinished -= 1;
                if self.unfinished == 0 {
                    self.clear();
                }
            }
            return Some(held);
        }
        None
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
        self.by_job.clear();
        self.roots.clear();
        self.jobs = 0;
    }

    fn update(&mut self) {
        for event in core::mem::take(&mut self.events) {
            match event {
                Event::Asked { key, importer } => {
                    let importer = importer.map(|it| self.module_named(it.to_utf8().slice()));
                    let key = key.to_utf8();
                    let index = self.push(key.slice(), importer, ImportState::Transpiling);
                    self.by_job.push(index);
                }
                Event::AskedAgain { key, importer } => {
                    let (key, importer) = (key.to_utf8(), importer.to_utf8());
                    let index = self.by_key.get(key.slice()).copied();
                    let importer = self.by_key.get(importer.slice()).copied();
                    if let (Some(index), Some(importer)) = (index, importer) {
                        self.add_import(importer, index);
                    }
                }
                Event::Finished(number) => {
                    let index = self.by_job[number.0];
                    self.modules[index.0].state = ImportState::Finished;
                }
            }
        }
    }

    fn module_named(&mut self, key: &[u8]) -> ModuleIndex {
        match self.by_key.get(key) {
            Some(&index) => index,
            None => self.push(key, None, ImportState::Finished),
        }
    }

    fn push(
        &mut self,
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
                    number: 0,
                    is_through: false,
                });
                RootIndex(self.roots.len() - 1)
            }
        };
        self.modules.push(ImportedModule {
            root,
            imports: Vec::new(),
            state,
            reached_by: 0,
            left_by: 0,
        });
        self.by_key.put(key, index);
        if let Some(importer) = importer {
            self.add_import(importer, index);
        }
        index
    }

    fn add_import(&mut self, importer: ModuleIndex, index: ModuleIndex) {
        let module = &mut self.modules[importer.0];
        module.imports.push(index);
        let root = &mut self.roots[module.root.0];
        if root.number > 0 && module.left_by == root.number {
            root.way.clear();
            root.is_through = false;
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
    fn is_first(&mut self, index: ModuleIndex) -> bool {
        self.first_unfinished(self.modules[index.0].root) == Some(index)
    }

    /// Goes on from where it stopped the last time. Whatever lies before that has finished, and has asked for all that it imports.
    fn first_unfinished(&mut self, root_index: RootIndex) -> Option<ModuleIndex> {
        let root = &mut self.roots[root_index.0];
        if root.is_through {
            return None;
        }
        if root.way.is_empty() {
            root.number += 1;
            root.way.push((root.module, 0));
            self.modules[root.module.0].reached_by = root.number;
        }
        while let Some((index, place)) = root.way.last_mut() {
            let module = &mut self.modules[index.0];
            if !matches!(module.state, ImportState::Finished) {
                return Some(*index);
            }
            let Some(&next) = module.imports.get(*place) else {
                module.left_by = root.number;
                root.way.pop();
                continue;
            };
            *place += 1;
            let next_module = &mut self.modules[next.0];
            if next_module.root == root_index && next_module.reached_by != root.number {
                next_module.reached_by = root.number;
                root.way.push((next, 0));
            }
        }
        root.is_through = true;
        None
    }
}
