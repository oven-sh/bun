use core::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use bun_ast::Loader;
use bun_ast::coverage::{FindPlaces, Place, PlacedInText};
use bun_collections::{StringArrayHashMap, StringSet};
use bun_core::strings;
use bun_options_types::code_coverage_options::CodeCoverageOptions;
use bun_paths::Path;
use bun_removable_features::removable_definition;
use bun_threading::Guarded;
use bun_threading::thread_pool::{Config, ThreadPool};

use crate::files::{Counts, Files, Origin, Text};
use crate::filter::{Filter, Project, absolute_path};
use crate::find_places;

/// The coverage of this process.
pub struct Collector {
    pub(crate) options: CodeCoverageOptions,
    pub(crate) filter: Filter,
    /// By the path of the module.
    running: Guarded<StringArrayHashMap<Vec<Running>>>,
    of_other_processes: Guarded<Files>,
    /// Tests can leave all threads of `WorkPool` waiting for a pipe.
    pub(crate) pool: ThreadPool,
}

struct Running {
    text: Arc<Text>,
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

    fn add_to(&self, files: &mut Files) {
        for (_, counts) in &self.counts {
            // A worker can still be adding to them, in no order with anything else.
            let mut counts: Vec<u64> = counts.iter().map(|it| it.load(Ordering::Relaxed)).collect();
            // Which files are fetched before an import fails depends on time.
            if counts.iter().all(|&it| it == 0) {
                continue;
            }
            counts.pop();
            let text = Arc::clone(&self.text);
            files.add(Counts { text, counts });
        }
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
    pub is_covered: bool,
}

impl Loading {
    pub fn find_places(&self) -> FindPlaces {
        match self.collector.ignores_source_maps() {
            true => |_, _| None,
            false => find_places,
        }
    }

    pub fn will_print(&self, loader: Loader, text: &[u8], counters: Option<u32>) -> Transpiling {
        Transpiling {
            collector: self.collector,
            text: Text::new(&self.path, self.origin, loader, text),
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
        let text = Text::new(&self.path, self.origin, loader, text);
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
    text: Arc<Text>,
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
            running: Guarded::default(),
            of_other_processes: Guarded::default(),
            pool: ThreadPool::init(Config {
                max_threads: bun_core::get_thread_count().into(),
                ..Config::default()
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
    pub fn will_load(&'static self, name: &[u8], loader: Loader, origin: Origin) -> Loading {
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
        }
    }

    fn count_printed(
        &'static self,
        text: Arc<Text>,
        placed: PlacedInText,
        printed: &[u8],
    ) -> Box<CountedText> {
        match self.ignores_source_maps() {
            true => self.count_as_written(&text.path, Origin::Memory, printed),
            false => self.count(text, placed),
        }
    }

    #[inline(never)]
    fn count_as_written(
        &'static self,
        path: &[u8],
        origin: Origin,
        code: &[u8],
    ) -> Box<CountedText> {
        removable_definition!(CodeCoverage, Collector::count_as_written);
        let placed = find_places(Loader::Js, code).unwrap_or_default();
        self.count(
            Text::new(path, origin, Loader::Js, code),
            placed.as_written(),
        )
    }

    /// `description`: the characters of what `describe_compiled_file` returned.
    pub fn count_compiled(&'static self, description: &[u8]) -> Option<Box<CountedText>> {
        let Counts { mut text, counts } = Counts::decode(description)?;
        Arc::get_mut(&mut text)?.path = self.filter.by_way_of_root(&text.path).as_bytes().into();
        let placed = PlacedInText {
            counters: counts.len() as u32,
            places: Vec::new(),
        };
        Some(self.count(text, placed))
    }

    fn count(&'static self, text: Arc<Text>, placed: PlacedInText) -> Box<CountedText> {
        Box::new(CountedText {
            collector: self,
            text,
            placed,
            counts: None,
        })
    }

    pub(crate) fn files(&self) -> Files {
        let mut files = Files::default();
        for counts in self.of_other_processes.lock().all() {
            files.add(counts.clone());
        }
        for running in self.running.lock().values().iter().flatten() {
            running.add_to(&mut files);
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

/// A string, in UTF-8, for a compiled program to hold.
pub fn describe_compiled_file(
    path: &[u8],
    origin: Origin,
    loader: Loader,
    text: &[u8],
    counters: u32,
) -> Vec<u8> {
    let counts = vec![0; counters as usize];
    let (text, mut encoded) = (Text::new(path, origin, loader, text), Vec::new());
    Counts { text, counts }.encode(&mut encoded);
    bun_core::handle_oom(strings::allocate_latin1_into_utf8(&encoded))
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
    let versions = bun_core::handle_oom(running.get_or_put(&this.text.path)).value_ptr;
    let is_same = |it: &mut Running| {
        it.text.is_same(&this.text) && it.counts[0].1.len() == this.placed.counters as usize + 1
    };
    let same = versions.extract_if(.., is_same).next();
    let mut version = same.unwrap_or_else(|| Running {
        text: Arc::clone(&this.text),
        counts: Vec::new(),
    });
    this.text = Arc::clone(&version.text);
    let counts = (this.counts).insert(version.counts_for_this_thread(this.placed.counters));
    versions.push(version);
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
