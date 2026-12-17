use core::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use bun_ast::Loader;
use bun_ast::coverage::{AddCounters, Place, PlacedInText};
use bun_collections::{StringArrayHashMap, StringSet};
use bun_core::StackCheck;
use bun_options_types::code_coverage_options::CodeCoverageOptions;
use bun_options_types::tsconfig::TSConfig;
use bun_paths::Path;
use bun_removable_features::removable_definition;
use bun_threading::Guarded;
use bun_threading::thread_pool::{Config, ThreadPool};

use crate::files::{Counts, Files, Origin, Text};
use crate::filter::{Filter, Project, absolute_path};
use crate::{Syntax, add_counters, find_places};

/// The coverage of this process.
pub struct Collector {
    pub(crate) options: CodeCoverageOptions,
    pub(crate) filter: Filter,
    thread_of_tests: u64,
    /// By the path of the module, in the order of the last loads by the tests.
    running: Guarded<StringArrayHashMap<Vec<Running>>>,
    of_other_processes: Guarded<Files>,
    /// Tests can leave all threads of `WorkPool` waiting for a pipe.
    pub(crate) pool: ThreadPool,
}

struct Running {
    text: Arc<Text>,
    is_loaded_by_tests: bool,
    /// By the thread that adds to them. The last of each is for `Bun::countStartOfModule`.
    counts: Vec<(u64, Arc<[AtomicU64]>)>,
}

impl Running {
    fn counts_for_this_thread(&mut self, counters: u32) -> Arc<[AtomicU64]> {
        let thread = bun_threading::current_thread_id();
        let mut all = self.counts.iter_mut();
        if let Some(found) = all.find_map(|(owner, counts)| {
            (*owner == thread || Arc::get_mut(counts).is_some()).then_some((owner, counts))
        }) {
            *found.0 = thread;
            return Arc::clone(found.1);
        }
        let counts: Arc<[AtomicU64]> = (0..=counters).map(|_| AtomicU64::new(0)).collect();
        self.counts.push((thread, Arc::clone(&counts)));
        counts
    }

    /// Whether it has run.
    fn add_to(&self, files: &mut Files, age: u64) -> bool {
        let mut has_run = false;
        for (_, counts) in &self.counts {
            // A worker can still be adding to them, in no order with anything else.
            let mut counts: Vec<u64> = counts.iter().map(|it| it.load(Ordering::Relaxed)).collect();
            // Which files are fetched before an import fails depends on time.
            if counts.iter().all(|&it| it == 0) {
                continue;
            }
            counts.pop();
            let text = Arc::clone(&self.text);
            files.add(Counts { text, counts, age });
            has_run = true;
        }
        has_run
    }
}

/// For the `JSC::SourceProvider` of a module.
pub struct CountedText {
    collector: &'static Collector,
    text: Arc<Text>,
    placed: PlacedInText,
    counts: Option<Arc<[AtomicU64]>>,
}

/// A module whose text is about to be read.
pub struct Loading {
    collector: &'static Collector,
    path: Path,
    origin: Origin,
    ts_config: TSConfig,
    pub is_covered: bool,
}

impl Loading {
    pub fn add_counters(&self) -> AddCounters {
        match self.collector.ignores_source_maps() {
            true => |_| None,
            false => add_counters,
        }
    }

    fn text(&self, loader: Loader, text: &[u8]) -> Text {
        let syntax = Syntax::new(loader, Some(self.ts_config));
        Text::new(&self.path, self.origin, syntax, text)
    }

    pub fn will_print(&self, loader: Loader, text: &[u8], counters: Option<u32>) -> Transpiling {
        Transpiling {
            collector: self.collector,
            text: self.text(loader, text),
            placed: PlacedInText {
                counters: counters.unwrap_or(0),
                places: Vec::with_capacity(counters.unwrap_or(0) as usize),
            },
        }
    }

    pub fn count_cached(
        &self,
        (loader, text): (Loader, &[u8]),
        placed: PlacedInText,
        printed: &[u8],
    ) -> Box<CountedText> {
        let text = self.text(loader, text);
        self.collector.count_printed(text, placed, printed)
    }

    /// JavaScriptCore gets a character for each byte of `code`.
    pub fn count_as_written(&self, code: &[u8]) -> Box<CountedText> {
        (self.collector).count_as_written(&self.path, self.origin, code)
    }

    /// `code` is a function in parentheses, which JavaScriptCore creates without running the statement.
    pub fn count_function_as_written(&self, code: &[u8]) -> Box<CountedText> {
        let mut counted = self.count_as_written(code);
        counted.placed.places.retain(|it| it.offset != 0);
        counted
    }
}

/// A file between the parser and the printer.
pub struct Transpiling {
    collector: &'static Collector,
    text: Text,
    pub placed: PlacedInText,
}

impl Transpiling {
    pub fn finish(self, printed: &[u8]) -> Box<CountedText> {
        (self.collector).count_printed(self.text, self.placed, printed)
    }
}

impl Collector {
    pub fn new(options: CodeCoverageOptions, project: Project) -> Collector {
        Collector {
            filter: Filter::new(&options, project),
            options,
            thread_of_tests: bun_threading::current_thread_id(),
            running: Guarded::default(),
            of_other_processes: Guarded::default(),
            pool: ThreadPool::init(Config {
                max_threads: bun_core::get_thread_count().into(),
                // For all that this thread could parse.
                stack_size: (u32::try_from(StackCheck::init().remaining()).unwrap_or(u32::MAX))
                    .saturating_add(Config::default().stack_size),
            }),
        }
    }

    pub fn ignores_source_maps(&self) -> bool {
        self.options.ignore_sourcemap
    }

    pub fn report_only(&self, changed_files: StringSet) {
        let _ = self.filter.changed_files.set(changed_files);
    }

    pub(crate) fn path_of(&self, name: &[u8], origin: Origin) -> Path {
        match origin {
            Origin::Disk if !name.starts_with(b"data:") => {
                self.filter.by_way_of_root(&absolute_path(name))
            }
            _ => self.filter.by_way_of_root(name),
        }
    }

    #[inline(never)]
    pub fn will_load(
        &'static self,
        name: &[u8],
        (loader, ts_config): (Loader, TSConfig),
        origin: Origin,
    ) -> Loading {
        removable_definition!(CodeCoverage, Collector::will_load);
        let path = self.path_of(name, origin);
        Loading {
            collector: self,
            is_covered: loader.is_javascript_like()
                && self.filter.is_source_file(&path)
                && self.filter.is_included(&path)
                && !self.filter.is_ignored(&path),
            path,
            origin,
            ts_config,
        }
    }

    fn count_printed(
        &'static self,
        text: Text,
        placed: PlacedInText,
        printed: &[u8],
    ) -> Box<CountedText> {
        match self.ignores_source_maps() {
            true => self.count_as_written(&text.path, Origin::Memory, printed),
            false => self.count(text, placed, printed),
        }
    }

    fn count_as_written(
        &'static self,
        path: &[u8],
        origin: Origin,
        code: &[u8],
    ) -> Box<CountedText> {
        let syntax = Syntax::new(Loader::Js, None);
        let placed = find_places(syntax, code).unwrap_or_default();
        self.count(
            Text::new(path, origin, syntax, code),
            placed.as_written(),
            code,
        )
    }

    fn count(&'static self, text: Text, placed: PlacedInText, code: &[u8]) -> Box<CountedText> {
        let places = bun_core::slice_as_bytes(&placed.places);
        let runs_as = bun_wyhash::hash_with_seed(bun_wyhash::hash(code), places);
        Box::new(CountedText {
            collector: self,
            text: Arc::new(Text { runs_as, ..text }),
            placed,
            counts: None,
        })
    }

    pub(crate) fn files(&self) -> Files {
        let mut files = Files::default();
        for counts in self.of_other_processes.lock().all() {
            files.add(counts.clone());
        }
        for versions in self.running.lock().values() {
            let mut age = 0;
            for it in versions.iter().rev() {
                if !it.is_loaded_by_tests {
                    it.add_to(&mut files, u64::MAX);
                } else if it.add_to(&mut files, age) {
                    age += 1;
                }
            }
        }
        files
    }

    /// For `add_encoded` in another process.
    pub fn for_each_encoded(&self, mut each: impl FnMut(&[u8])) {
        let mut encoded = Vec::new();
        for counts in self.files().all() {
            encoded.clear();
            counts.encode(&mut encoded);
            each(&encoded);
        }
    }

    pub fn has_counts_of_other_processes(&self) -> bool {
        self.of_other_processes.lock().all().next().is_some()
    }

    /// Tests can write to the pipe that `encoded` is from.
    pub fn add_encoded(&self, encoded: &[u8]) {
        if let Some(counts) = Counts::decode(encoded) {
            self.of_other_processes.lock().add(counts);
        }
    }
}

/// `JSC::CoverageCounters`
#[repr(C)]
struct Counters {
    places: *const Place,
    place_count: usize,
    counts: *mut u64,
    count: usize,
}

/// On the thread that runs the module. The pointers are valid as long as `this`.
#[inline(never)]
#[unsafe(no_mangle)]
extern "C" fn Bun__CountedText__start(this: &mut CountedText) -> Counters {
    removable_definition!(CodeCoverage, Bun__CountedText__start);
    let mut running = this.collector.running.lock();
    let versions = running.get_or_put(&this.text.path).value_ptr;
    let is_same = |it: &Running| {
        it.text.is_same(&this.text) && it.counts[0].1.len() == this.placed.counters as usize + 1
    };
    let index = versions.iter().position(is_same).unwrap_or_else(|| {
        versions.push(Running {
            text: Arc::clone(&this.text),
            is_loaded_by_tests: false,
            counts: Vec::new(),
        });
        versions.len() - 1
    });
    this.text = Arc::clone(&versions[index].text);
    let counts = (this.counts).insert(versions[index].counts_for_this_thread(this.placed.counters));
    if bun_threading::current_thread_id() == this.collector.thread_of_tests {
        versions[index].is_loaded_by_tests = true;
        versions[index..].rotate_left(1);
    }
    Counters {
        places: this.placed.places.as_ptr(),
        place_count: this.placed.places.len(),
        counts: counts.as_ptr().cast::<u64>().cast_mut(),
        count: counts.len(),
    }
}

/// `added` characters have taken the place of the first `removed` ones.
#[unsafe(no_mangle)]
extern "C" fn Bun__CountedText__didReplaceStart(this: &mut CountedText, removed: u32, added: u32) {
    for place in &mut this.placed.places {
        place.offset = (place.offset.checked_sub(removed)).map_or(0, |it| it.saturating_add(added));
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__CountedText__destroy(this: Box<CountedText>) {
    drop(this);
}
