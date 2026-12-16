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
    /// The modules that no `import` statement in `modules` asked for. They don't wait for each other.
    roots: Vec<ModuleIndex>,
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

struct ImportedModule {
    importer: Option<ModuleIndex>,
    /// In the importer's `imports`.
    place: usize,
    imports: Vec<ModuleIndex>,
    /// Nothing in `imports` before it is unfinished.
    first_unfinished: usize,
    state: ImportState,
    /// Of this module and everything below it.
    unfinished: usize,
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
            let first = self.first_below(self.roots[root]);
            let Some(index) = first else {
                continue;
            };
            match &self.modules[index.0].state {
                ImportState::Held(held) if is_wanted(held) => {}
                _ => continue,
            }
            let held = self.take_held(index)?;
            if let Held::File(_) = held {
                self.modules[index.0].state = ImportState::Finished;
                self.remove_unfinished(index, 1);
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
                    self.add_unfinished(index, 1);
                }
                Event::AskedAgain { key, importer } => {
                    self.move_below(key.to_utf8().slice(), importer.to_utf8().slice());
                }
                Event::Finished(number) => {
                    let index = self.by_job[number.0];
                    self.modules[index.0].state = ImportState::Finished;
                    self.remove_unfinished(index, 1);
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
        let siblings = match importer {
            Some(importer) => &mut self.modules[importer.0].imports,
            None => &mut self.roots,
        };
        let place = siblings.len();
        siblings.push(index);
        self.modules.push(ImportedModule {
            importer,
            place,
            imports: Vec::new(),
            first_unfinished: 0,
            state,
            unfinished: 0,
        });
        self.by_key.put(key, index);
        index
    }

    /// The module stands where the first statement that asks for it, in the order of the program, puts it.
    fn move_below(&mut self, key: &[u8], importer: &[u8]) {
        let (Some(&index), Some(&importer)) = (self.by_key.get(key), self.by_key.get(importer))
        else {
            return;
        };
        let module = &self.modules[index.0];
        let (Some(old_importer), unfinished) = (module.importer, module.unfinished) else {
            return;
        };
        if unfinished == 0 || old_importer == importer || self.is_below(importer, index) {
            return;
        }
        let old_path = self.path_of(index);
        let mut path = self.path_of(importer);
        path.push(self.modules[importer.0].imports.len());
        if path[0] != old_path[0] || path >= old_path {
            return;
        }

        self.remove_unfinished(index, unfinished);
        let place = self.modules[index.0].place;
        self.modules[old_importer.0].imports.remove(place);
        for later in place..self.modules[old_importer.0].imports.len() {
            let sibling = self.modules[old_importer.0].imports[later];
            self.modules[sibling.0].place = later;
        }
        let first_unfinished = &mut self.modules[old_importer.0].first_unfinished;
        *first_unfinished = place.min(*first_unfinished);

        let imports = &mut self.modules[importer.0].imports;
        let place = imports.len();
        imports.push(index);
        self.modules[index.0].importer = Some(importer);
        self.modules[index.0].place = place;
        self.add_unfinished(index, unfinished);
    }

    fn is_below(&self, module: ModuleIndex, above: ModuleIndex) -> bool {
        let mut current = Some(module);
        while let Some(index) = current {
            if index == above {
                return true;
            }
            current = self.modules[index.0].importer;
        }
        false
    }

    /// The place of the root, and then of each module down to this one.
    fn path_of(&self, index: ModuleIndex) -> Vec<usize> {
        let mut path = Vec::new();
        let mut current = Some(index);
        while let Some(index) = current {
            let module = &self.modules[index.0];
            path.push(module.place);
            current = module.importer;
        }
        path.reverse();
        path
    }

    fn add_unfinished(&mut self, index: ModuleIndex, count: usize) {
        let mut current = index;
        loop {
            let module = &mut self.modules[current.0];
            module.unfinished += count;
            let Some(importer) = module.importer else {
                return;
            };
            let place = module.place;
            let importer_module = &mut self.modules[importer.0];
            importer_module.first_unfinished = place.min(importer_module.first_unfinished);
            current = importer;
        }
    }

    fn remove_unfinished(&mut self, index: ModuleIndex, count: usize) {
        let mut current = Some(index);
        while let Some(index) = current {
            let module = &mut self.modules[index.0];
            module.unfinished -= count;
            current = module.importer;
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
        let mut module = &self.modules[index.0];
        while let Some(importer) = module.importer {
            let importer = &self.modules[importer.0];
            let before =
                &importer.imports[importer.first_unfinished.min(module.place)..module.place];
            if before.iter().any(|it| self.modules[it.0].unfinished > 0) {
                return false;
            }
            module = importer;
        }
        true
    }

    /// The first unfinished module.
    fn first_below(&mut self, mut index: ModuleIndex) -> Option<ModuleIndex> {
        loop {
            let module = &self.modules[index.0];
            if !matches!(module.state, ImportState::Finished) {
                return Some(index);
            }
            if module.unfinished == 0 {
                return None;
            }
            let is_unfinished = |it: &ModuleIndex| self.modules[it.0].unfinished > 0;
            let from = module.first_unfinished;
            let place = from + module.imports[from..].iter().position(is_unfinished)?;
            let next = module.imports[place];
            self.modules[index.0].first_unfinished = place;
            index = next;
        }
    }
}
