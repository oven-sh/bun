use bun_aot::load::source_provider::{
    FILE_NAMESPACE, Failed, LoadRequest, Loaded, ModuleName, Resolution, ResolveRequest,
    SourceOrigin,
};
use bun_ast::{Kind, Loader, Log, Msg, Range};
use bun_ptr::detach_lifetime;
use bun_sema::util::{FxHashMap, ShardedMap, SharedSort};
use bun_threading::{Condvar, Guarded};
use core::ptr::NonNull;
use std::borrow::Cow;

use super::options::in_memory_files_by_path;
use crate::BundleV2;
use crate::DeferredBatchTask::DeferredBatch;
use crate::bun_fs as Fs;
use crate::bundle_v2::api::JSBundler::{
    Load, LoadOwner, LoadValue, MiniImportRecord, Plugin, Resolve, ResolveOwner, ResolveValue,
    WaiterSource, importer_namespace_for_plugins,
};
use crate::bundle_v2::dispatch::CompletionHandle;
use crate::options::Target;

#[derive(Default)]
enum Pending {
    #[default]
    Nothing,
    /// Of the thread that has lent the turn until it is woken.
    Sleeper(CompletionHandle<'static>),
    DeferNotice,
}

#[derive(Default)]
struct WaiterState {
    pending: Pending,
    answer: Option<Answer>,
    messages: Vec<Msg>,
}

#[allow(clippy::large_enum_variant)]
enum Answer {
    Load(LoadValue),
    Resolve(ResolveValue),
    ResolveBatch(Vec<(ResolveValue, Vec<Msg>)>),
    Drained,
}

#[allow(clippy::large_enum_variant)]
enum WakeReason {
    Answered(Answer),
    Deferred,
}

#[derive(Default)]
pub struct PluginWaiter {
    state: Guarded<WaiterState>,
    changed: Condvar,
}

impl PluginWaiter {
    pub fn defer(&self) {
        let mut state = self.state.lock();
        self.wake(&mut state);
        state.pending = Pending::DeferNotice;
    }

    pub(crate) fn with_messages(&self, messages: Vec<Msg>) -> &Self {
        self.state.lock().messages = messages;
        self
    }

    fn log_messages(&self, log: &Log) {
        for message in self.state.lock().messages.drain(..) {
            log.add_and_count(message);
        }
    }

    pub(crate) fn answer_load(&self, value: LoadValue) {
        self.answer(Answer::Load(value));
    }

    pub(crate) fn answer_resolve(&self, value: ResolveValue) {
        self.answer(Answer::Resolve(value));
    }

    pub(crate) fn answer_drained(&self) {
        self.answer(Answer::Drained);
    }

    fn answer(&self, answer: Answer) {
        let mut state = self.state.lock();
        debug_assert!(state.answer.is_none());
        state.answer = Some(answer);
        // Still locked: once the sleeper has the answer, `shut_down` may free the waiter.
        self.wake(&mut state);
    }

    fn wake(&self, state: &mut WaiterState) {
        if let Pending::Sleeper(sleeper) = state.pending {
            state.pending = Pending::Nothing;
            sleeper.turn.answer_sent();
        }
        self.changed.broadcast();
    }

    fn lend_turn<R>(&self, completion: CompletionHandle<'static>, wait: fn(&Self) -> R) -> R {
        let mut state = self.state.lock();
        if state.answer.is_some() || matches!(state.pending, Pending::DeferNotice) {
            drop(state);
            return wait(self);
        }
        state.pending = Pending::Sleeper(completion);
        drop(state);
        let result = completion.wait_for_plugins(|| wait(self));
        completion.turn.answer_taken();
        result
    }

    fn wait(&self) -> WakeReason {
        let mut state = self.state.lock();
        loop {
            if let Some(answer) = state.answer.take() {
                return WakeReason::Answered(answer);
            }
            if let Pending::DeferNotice = state.pending {
                state.pending = Pending::Nothing;
                return WakeReason::Deferred;
            }
            self.changed.wait_guarded(&mut state);
        }
    }

    fn wait_for_answer(&self) -> Answer {
        let mut state = self.state.lock();
        loop {
            if let Some(answer) = state.answer.take() {
                return answer;
            }
            self.changed.wait_guarded(&mut state);
        }
    }
}

struct BatchAnswers {
    values: Vec<(ResolveValue, Vec<Msg>)>,
    unanswered: usize,
}

/// Requests whose thread is woken once, by the last answer.
pub struct ResolveBatch {
    answers: Guarded<BatchAnswers>,
    waiter: NonNull<PluginWaiter>,
}

impl ResolveBatch {
    pub(crate) fn answer(&self, place: usize, value: ResolveValue, messages: Vec<Msg>) {
        let mut answers = self.answers.lock();
        answers.values[place] = (value, messages);
        answers.unanswered -= 1;
        if answers.unanswered > 0 {
            return;
        }
        let values = core::mem::take(&mut answers.values);
        drop(answers);
        let waiter = self.waiter;
        // SAFETY: the pool owns the waiter. Once that has the answer, the batch may be freed.
        unsafe { waiter.as_ref() }.answer(Answer::ResolveBatch(values));
    }
}

#[derive(Default)]
struct WaiterPool {
    #[expect(
        clippy::vec_box,
        reason = "requests in flight point at their waiter, so growing the list must not move it"
    )]
    all: Vec<Box<PluginWaiter>>,
    idle: Vec<NonNull<PluginWaiter>>,
}

// SAFETY: `idle` points into `all`, and both are reached only under the lock around the pool.
unsafe impl Send for WaiterPool {}

impl WaiterPool {
    fn acquire(&mut self) -> NonNull<PluginWaiter> {
        if let Some(waiter) = self.idle.pop() {
            // SAFETY: `all` owns every waiter until the pool drops.
            *unsafe { waiter.as_ref() }.state.lock() = WaiterState::default();
            return waiter;
        }
        self.all.push(Box::default());
        NonNull::from(&mut **self.all.last_mut().expect("a waiter was just pushed"))
    }

    fn release(&mut self, waiter: NonNull<PluginWaiter>) {
        self.idle.push(waiter);
    }
}

struct PendingLoad {
    path: Box<[u8]>,
    namespace: Box<[u8]>,
    waiter: NonNull<PluginWaiter>,
}

// SAFETY: reached only under the lock around the list that holds it.
unsafe impl Send for PendingLoad {}

impl PendingLoad {
    fn name(&self) -> (&[u8], &[u8]) {
        (&self.namespace, &self.path)
    }
}

struct PendingDeferredLoad {
    pending: PendingLoad,
    default_loader: Loader,
    file: Option<Cow<'static, [u8]>>,
}

struct SharedPlugins(NonNull<Plugin>);

// SAFETY: the plugins never change, and the one method called on them locks each filter itself.
unsafe impl Sync for SharedPlugins {}

struct Carrier(NonNull<BundleV2<'static>>);

// SAFETY: reached only under the lock around it.
unsafe impl Send for Carrier {}

pub(crate) struct PluginRequests {
    plugins: SharedPlugins,
    completion: CompletionHandle<'static>,
    post: Guarded<Carrier>,
    waiters: Guarded<WaiterPool>,
    deferred: Guarded<Vec<PendingDeferredLoad>>,
    drain_waiter: Box<PluginWaiter>,
    // The bundler knows a file of `files` by its key as it is written, and that is what it tells plugins.
    written_keys: FxHashMap<Vec<u8>, Box<[u8]>>,
    specifiers_matched: ShardedMap<Vec<u8>, bool>,
    files_matched: ShardedMap<Vec<u8>, bool>,
}

impl PluginRequests {
    pub(crate) fn new(bundle: NonNull<BundleV2<'static>>) -> PluginRequests {
        // SAFETY: the caller owns the carrier, and no other thread has it yet.
        let carrier = unsafe { bundle.as_ref() };
        let working_directory = Fs::FileSystem::get().top_level_dir();
        let in_memory_files = carrier.file_map.into_iter();
        let in_memory_files =
            in_memory_files.flat_map(|files| in_memory_files_by_path(files, working_directory));
        PluginRequests {
            plugins: SharedPlugins(carrier.plugins.expect("plugin requests need plugins")),
            completion: carrier.completion.expect("plugins come with one"),
            post: Guarded::new(Carrier(bundle)),
            waiters: Guarded::default(),
            deferred: Guarded::default(),
            drain_waiter: Box::default(),
            written_keys: (in_memory_files.map(|(path, (key, _))| (path, Box::from(key))))
                .collect(),
            specifiers_matched: ShardedMap::default(),
            files_matched: ShardedMap::default(),
        }
    }

    pub(crate) fn resolve(
        &self,
        request: &ResolveRequest<'_>,
        log: &mut Log,
    ) -> Result<Resolution, Failed> {
        if !self.has_resolve_plugin(request) {
            return Ok(Resolution::NotHandled);
        }

        let told_path = self.told_path(request.importer);
        // SAFETY: this thread waits below for the answer, after which nothing reads the record.
        let record = unsafe { create_record(request, &told_path) };
        let waiter = self.waiters.lock().acquire();
        self.with_bundle(|bundle| {
            let mut resolve = Box::new(Resolve::init(bundle, record));
            resolve.owner = ResolveOwner::Waiter(waiter);
            resolve.dispatch(bundle);
        });
        // SAFETY: the pool owns every waiter until `self` drops.
        let answer = self.wait_for_answer(unsafe { waiter.as_ref() }, log);
        self.waiters.lock().release(waiter);

        match answer {
            Answer::Resolve(value) => resolution_from_value(value, log),
            Answer::Load(_) | Answer::ResolveBatch(_) | Answer::Drained => {
                unreachable!("a resolve request gets a resolve answer")
            }
        }
    }

    pub(crate) fn resolve_all(
        &self,
        requests: &[ResolveRequest<'_>],
    ) -> Vec<(Result<Resolution, Failed>, Log)> {
        let places = 0..requests.len();
        let asked: Vec<usize> = places
            .filter(|&it| self.has_resolve_plugin(&requests[it]))
            .collect();
        let mut resolutions: Vec<(Result<Resolution, Failed>, Log)> = (requests.iter())
            .map(|_| (Ok(Resolution::NotHandled), Log::init()))
            .collect();
        if asked.is_empty() {
            return resolutions;
        }
        let waiter = self.waiters.lock().acquire();
        let batch = ResolveBatch {
            answers: Guarded::new(BatchAnswers {
                values: asked
                    .iter()
                    .map(|_| (ResolveValue::Pending, Vec::new()))
                    .collect(),
                unanswered: asked.len(),
            }),
            waiter,
        };
        let told_paths: Vec<Cow<'_, [u8]>> = (asked.iter())
            .map(|&it| self.told_path(requests[it].importer))
            .collect();
        self.with_bundle(|bundle| {
            for (place, (&it, told_path)) in asked.iter().zip(&told_paths).enumerate() {
                let request = &requests[it];
                // SAFETY: this thread waits below for the answers, after which nothing reads the records.
                let record = unsafe { create_record(request, told_path) };
                let mut resolve = Box::new(Resolve::init(bundle, record));
                resolve.owner = ResolveOwner::Batch(NonNull::from(&batch), place);
                resolve.dispatch(bundle);
            }
        });
        // SAFETY: the pool owns every waiter until `self` drops.
        let answer =
            unsafe { waiter.as_ref() }.lend_turn(self.completion, PluginWaiter::wait_for_answer);
        self.waiters.lock().release(waiter);

        let Answer::ResolveBatch(values) = answer else {
            unreachable!("a batch gets the answers of a batch");
        };
        for (it, (value, messages)) in asked.into_iter().zip(values) {
            let (resolution, log) = &mut resolutions[it];
            for message in messages {
                log.add_and_count(message);
            }
            *resolution = resolution_from_value(value, log);
        }
        resolutions
    }

    // The filters are matched one thread at a time.
    fn has_resolve_plugin(&self, request: &ResolveRequest<'_>) -> bool {
        let specifier = request.specifier;
        let importer_namespace = importer_namespace(request);
        // `specifiers_matched` is for the importers that are files. Elsewhere a filter with a namespace can match.
        if importer_namespace != FILE_NAMESPACE {
            return (self.plugins()).has_resolve_matches(importer_namespace, specifier);
        }
        if let Some(&is_matched) = self.specifiers_matched.get_ref(specifier) {
            return is_matched;
        }
        let is_matched = (self.plugins()).has_resolve_matches(FILE_NAMESPACE, specifier);
        *self
            .specifiers_matched
            .insert_ref(specifier.to_vec(), is_matched)
    }

    fn written_key(&self, module: ModuleName<'_>) -> Option<&[u8]> {
        if module.namespace != FILE_NAMESPACE {
            return None;
        }
        self.written_keys.get(module.path).map(|key| &**key)
    }

    fn told_path<'p>(&'p self, module: ModuleName<'p>) -> Cow<'p, [u8]> {
        if module.namespace != FILE_NAMESPACE {
            return Cow::Borrowed(module.path);
        }
        match self.written_key(module) {
            Some(key) => Cow::Borrowed(key),
            // The compiler writes `C:/a/b.ts`. A filter may be written for `C:\a\b.ts`.
            None => bun_paths::to_native(module.path),
        }
    }

    pub(crate) fn has_load_plugin(&self, module: ModuleName<'_>) -> bool {
        let told_path = self.told_path(module);
        let path = Fs::Path::init_with_namespace(&told_path, module.namespace);
        if module.namespace != FILE_NAMESPACE {
            return self.plugins().has_load_matches(&path);
        }
        if let Some(&is_matched) = self.files_matched.get_ref(module.path) {
            return is_matched;
        }
        let is_matched = self.plugins().has_load_matches(&path);
        *self
            .files_matched
            .insert_ref(module.path.to_vec(), is_matched)
    }

    pub(crate) fn load(&self, request: &LoadRequest<'_>, log: &mut Log) -> Result<Loaded, Failed> {
        if !self.has_load_plugin(request.module) {
            return Ok(Loaded::from_file(
                (request.read_file)(),
                request.default_loader,
            ));
        }

        let pending = self.post_load(request);
        // SAFETY: the pool owns every waiter until `self` drops.
        let waiter = unsafe { pending.waiter.as_ref() };
        match waiter.lend_turn(self.completion, PluginWaiter::wait) {
            WakeReason::Answered(answer) => {
                waiter.log_messages(log);
                self.release_load(pending);
                loaded_from_value(
                    load_value(answer),
                    request.read_file,
                    request.default_loader,
                    log,
                )
            }
            WakeReason::Deferred => {
                let file = (request.read_file)();
                self.deferred.lock().push(PendingDeferredLoad {
                    pending,
                    default_loader: request.default_loader,
                    file,
                });
                Ok(Loaded::Deferred)
            }
        }
    }

    pub(crate) fn finish_deferred_loads(
        &self,
        log: &mut Log,
    ) -> Vec<(Vec<u8>, Vec<u8>, Result<Loaded, Failed>)> {
        let mut deferred = core::mem::take(&mut *self.deferred.lock());
        if deferred.is_empty() {
            return Vec::new();
        }
        self.drain_defer_promises();
        deferred
            .shared_sort_unstable_by(|left, right| left.pending.name().cmp(&right.pending.name()));
        deferred
            .into_iter()
            .map(|entry| self.finish_deferred_load(entry, log))
            .collect()
    }

    pub(crate) fn shut_down(self) {
        let mut scratch = Log::init();
        let _ = self.finish_deferred_loads(&mut scratch);
    }

    fn plugins(&self) -> &Plugin {
        // SAFETY: the plugins outlive the build. `Plugin` is an opaque FFI type, so a shared
        // reference claims nothing about the bytes the JS thread changes.
        unsafe { self.plugins.0.as_ref() }
    }

    fn with_bundle<R>(&self, work: impl FnOnce(&mut BundleV2<'static>) -> R) -> R {
        let mut bundle = self.post.lock();
        // SAFETY: the carrier outlives `self`. The lock admits one posting thread at a time. A post
        // writes `drain_defer_task.waiter` alone, which no other thread touches before the hop is
        // posted, and otherwise reads fields that do not change while the build runs.
        work(unsafe { bundle.0.as_mut() })
    }

    fn wait_for_answer(&self, waiter: &PluginWaiter, log: &Log) -> Answer {
        let answer = waiter.lend_turn(self.completion, PluginWaiter::wait_for_answer);
        waiter.log_messages(log);
        answer
    }

    fn post_load(&self, request: &LoadRequest<'_>) -> PendingLoad {
        let waiter = self.waiters.lock().acquire();
        let module = request.module;
        let source = if self.written_key(module).is_some() {
            let absolute_path = bun_paths::to_native(module.path).into();
            WaiterSource::InMemoryFile { absolute_path }
        } else {
            WaiterSource::Namespace(module.namespace.into())
        };
        let owner = LoadOwner::Waiter {
            waiter,
            path: self.told_path(module).into(),
            source,
            with: request.attributes[..].into(),
        };
        self.with_bundle(|bundle| Box::new(Load::init(bundle, owner)).dispatch(bundle));
        PendingLoad {
            path: request.module.path.into(),
            namespace: request.module.namespace.into(),
            waiter,
        }
    }

    fn release_load(&self, pending: PendingLoad) -> (Vec<u8>, Vec<u8>) {
        self.waiters.lock().release(pending.waiter);
        (pending.namespace.into_vec(), pending.path.into_vec())
    }

    fn drain_defer_promises(&self) {
        debug_assert!(self.drain_waiter.state.lock().answer.is_none());
        let drain_waiter = NonNull::from_ref(self.drain_waiter.as_ref());
        self.with_bundle(|bundle| {
            debug_assert!(bundle.drain_defer_task.waiter.get().is_none());
            bundle.drain_defer_task.waiter.set(Some(drain_waiter));
            // SAFETY: waited for below, by the only caller at a time.
            unsafe { DeferredBatch::schedule(bundle) };
        });
        match self.drain_waiter.wait_for_answer() {
            Answer::Drained => {}
            Answer::Load(_) | Answer::Resolve(_) | Answer::ResolveBatch(_) => {
                unreachable!("the drain waiter belongs to no request")
            }
        }
    }

    fn finish_deferred_load(
        &self,
        entry: PendingDeferredLoad,
        log: &mut Log,
    ) -> (Vec<u8>, Vec<u8>, Result<Loaded, Failed>) {
        let PendingDeferredLoad {
            pending,
            default_loader,
            file,
        } = entry;
        // SAFETY: the pool owns every waiter until `self` drops.
        let value = load_value(self.wait_for_answer(unsafe { pending.waiter.as_ref() }, log));
        let (namespace, path) = self.release_load(pending);
        let loaded = loaded_from_value(value, || file, default_loader, log);
        (namespace, path, loaded)
    }
}

fn importer_namespace<'a>(request: &ResolveRequest<'a>) -> &'a [u8] {
    importer_namespace_for_plugins(request.importer.namespace, request.is_importer_from_plugin)
}

/// # Safety
/// The request is answered before `request` and `told_path` go.
unsafe fn create_record(
    request: &ResolveRequest<'_>,
    told_path: &[u8],
) -> MiniImportRecord<'static> {
    // SAFETY: by the caller.
    let (source_file, resolve_dir, importer_namespace, specifier) = unsafe {
        (
            detach_lifetime(told_path),
            detach_lifetime(request.resolve_dir.unwrap_or_default()),
            detach_lifetime(importer_namespace(request)),
            detach_lifetime(request.specifier),
        )
    };
    MiniImportRecord {
        kind: request.kind,
        source_file,
        resolve_dir,
        importer_namespace,
        plugin_data: None,
        specifier,
        with: request.attributes.to_vec(),
        importer_source_index: u32::MAX,
        import_record_index: 0,
        range: Range::NONE,
        original_target: Target::Bun,
        loader: None,
    }
}

fn load_value(answer: Answer) -> LoadValue {
    match answer {
        Answer::Load(value) => value,
        Answer::Resolve(_) | Answer::ResolveBatch(_) | Answer::Drained => {
            unreachable!("a load request gets a load answer")
        }
    }
}

fn resolution_from_value(value: ResolveValue, log: &mut Log) -> Result<Resolution, Failed> {
    match value {
        ResolveValue::NoMatch => Ok(Resolution::NotHandled),
        ResolveValue::Success(success) if success.external => Ok(Resolution::External {
            specifier: success.path.into_vec(),
        }),
        ResolveValue::Success(success) => Ok(Resolution::Module {
            namespace: if success.namespace.is_empty() {
                FILE_NAMESPACE.to_vec()
            } else {
                success.namespace.into_vec()
            },
            path: success.path.into_vec(),
        }),
        ResolveValue::Err(message) => {
            record_message(message, log)?;
            Ok(Resolution::NotHandled)
        }
        ResolveValue::Pending => {
            unreachable!("a resolve request is answered with a value")
        }
    }
}

fn loaded_from_value(
    value: LoadValue,
    read_file: impl FnOnce() -> Option<Cow<'static, [u8]>>,
    default_loader: Loader,
    log: &mut Log,
) -> Result<Loaded, Failed> {
    match value {
        LoadValue::Success(success) => Ok(Loaded::Source {
            contents: Cow::Owned(success.source_code.into_vec()),
            loader: success.loader,
            origin: SourceOrigin::Plugin,
            resolve_dir: (!success.resolve_dir.is_empty()).then_some(success.resolve_dir),
        }),
        LoadValue::NoMatch => Ok(Loaded::from_file(read_file(), default_loader)),
        LoadValue::Err(message) => {
            record_message(message, log)?;
            Ok(Loaded::from_file(read_file(), default_loader))
        }
        LoadValue::Pending => {
            unreachable!("a load request is answered with a value")
        }
    }
}

fn record_message(message: Msg, log: &Log) -> Result<(), Failed> {
    let kind = message.kind;
    log.add_and_count(message);
    if kind == Kind::Err {
        return Err(Failed);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bundle_v2::api::JSBundler::{LoadSuccess, ResolveSuccess};
    use std::time::Duration;

    fn is_load_answer(reason: &WakeReason) -> bool {
        matches!(
            reason,
            WakeReason::Answered(Answer::Load(LoadValue::NoMatch))
        )
    }

    fn message(kind: Kind) -> Msg {
        Msg {
            kind,
            ..Default::default()
        }
    }

    fn counts(log: &Log) -> (u32, u32, usize) {
        (log.errors.get(), log.warnings.get(), log.msgs.len())
    }

    fn resolve_success(namespace: &[u8], external: bool) -> ResolveValue {
        ResolveValue::Success(ResolveSuccess {
            path: Box::from(&b"/p/a.ts"[..]),
            namespace: Box::from(namespace),
            external,
            ..Default::default()
        })
    }

    fn file() -> Option<Cow<'static, [u8]>> {
        Some(Cow::Borrowed(b"from file"))
    }

    fn is_file_source(loaded: &Result<Loaded, Failed>) -> bool {
        matches!(
            loaded,
            Ok(Loaded::Source { contents, loader: Loader::Ts, origin: SourceOrigin::File, .. })
                if &**contents == b"from file"
        )
    }

    #[test]
    fn answer_before_wait() {
        let waiter = PluginWaiter::default();
        waiter.answer_load(LoadValue::NoMatch);
        assert!(is_load_answer(&waiter.wait()));
    }

    #[test]
    fn answer_from_second_thread() {
        let waiter = PluginWaiter::default();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(10));
                waiter.answer_resolve(ResolveValue::NoMatch);
            });
            assert!(matches!(
                waiter.wait(),
                WakeReason::Answered(Answer::Resolve(ResolveValue::NoMatch))
            ));
        });
    }

    #[test]
    fn defer_then_answer() {
        let waiter = PluginWaiter::default();
        waiter.defer();
        assert!(matches!(waiter.wait(), WakeReason::Deferred));
        waiter.answer_load(LoadValue::NoMatch);
        assert!(matches!(
            waiter.wait_for_answer(),
            Answer::Load(LoadValue::NoMatch)
        ));
    }

    #[test]
    fn answer_wins_over_defer() {
        let waiter = PluginWaiter::default();
        waiter.defer();
        waiter.answer_load(LoadValue::NoMatch);
        assert!(is_load_answer(&waiter.wait()));
    }

    #[test]
    fn pool_reuses_clean_waiter() {
        let mut pool = WaiterPool::default();
        let first = pool.acquire();
        // SAFETY: the pool is alive.
        unsafe { first.as_ref() }.defer();
        // SAFETY: the pool is alive.
        unsafe { first.as_ref() }.answer_drained();
        pool.release(first);

        let second = pool.acquire();
        assert_eq!(first, second);
        assert_eq!(pool.all.len(), 1);
        // SAFETY: the pool is alive.
        let state = unsafe { second.as_ref() }.state.lock();
        assert!(matches!(state.pending, Pending::Nothing));
        assert!(state.answer.is_none());
    }

    #[test]
    fn pool_creates_waiter_when_none_is_idle() {
        let mut pool = WaiterPool::default();
        let first = pool.acquire();
        let second = pool.acquire();
        assert_ne!(first, second);
        assert_eq!(pool.all.len(), 2);
    }

    #[test]
    fn defer_of_other_waiter_wakes_nobody() {
        let waiter = PluginWaiter::default();
        let other = PluginWaiter::default();
        std::thread::scope(|scope| {
            let sleeper = scope.spawn(|| is_load_answer(&waiter.wait()));
            other.defer();
            std::thread::sleep(Duration::from_millis(10));
            assert!(!sleeper.is_finished());
            waiter.answer_load(LoadValue::NoMatch);
            assert!(sleeper.join().unwrap());
        });
    }

    #[test]
    fn resolve_answers() {
        let mut log = Log::init();
        assert!(matches!(
            resolution_from_value(ResolveValue::NoMatch, &mut log),
            Ok(Resolution::NotHandled)
        ));
        assert!(matches!(
            resolution_from_value(resolve_success(b"virtual", false), &mut log),
            Ok(Resolution::Module { namespace, path })
                if namespace == b"virtual" && path == b"/p/a.ts"
        ));
        assert!(matches!(
            resolution_from_value(resolve_success(b"", false), &mut log),
            Ok(Resolution::Module { namespace, .. }) if namespace == FILE_NAMESPACE
        ));
        assert_eq!(counts(&log), (0, 0, 0));
    }

    #[test]
    fn external_answer_carries_plugin_path() {
        let mut log = Log::init();
        for namespace in [&b""[..], b"virtual"] {
            assert!(matches!(
                resolution_from_value(resolve_success(namespace, true), &mut log),
                Ok(Resolution::External { specifier }) if specifier == b"/p/a.ts"
            ));
        }
        assert_eq!(counts(&log), (0, 0, 0));
    }

    #[test]
    fn resolve_error_fails() {
        let mut log = Log::init();
        let value = ResolveValue::Err(message(Kind::Err));
        let answer = resolution_from_value(value, &mut log);
        assert!(answer.is_err());
        assert_eq!(counts(&log), (1, 0, 1));
    }

    #[test]
    fn resolve_warning_is_not_handled() {
        let mut log = Log::init();
        let value = ResolveValue::Err(message(Kind::Warn));
        let answer = resolution_from_value(value, &mut log);
        assert!(matches!(answer, Ok(Resolution::NotHandled)));
        assert_eq!(counts(&log), (0, 1, 1));
    }

    #[test]
    fn load_success_is_from_plugin() {
        let mut log = Log::init();
        let value = LoadValue::Success(LoadSuccess {
            source_code: Box::from(&b"from plugin"[..]),
            loader: Loader::Json,
            resolve_dir: Box::default(),
        });
        let loaded = loaded_from_value(
            value,
            || unreachable!("an answered load reads no file"),
            Loader::Ts,
            &mut log,
        );
        assert!(matches!(
            loaded,
            Ok(Loaded::Source { contents, loader: Loader::Json, origin: SourceOrigin::Plugin, .. })
                if &*contents == b"from plugin"
        ));
    }

    #[test]
    fn declined_load_reads_file() {
        let mut log = Log::init();
        let loaded = loaded_from_value(LoadValue::NoMatch, file, Loader::Ts, &mut log);
        assert!(is_file_source(&loaded));
        assert_eq!(counts(&log), (0, 0, 0));
    }

    #[test]
    fn declined_load_without_file_is_not_found() {
        let mut log = Log::init();
        let loaded = loaded_from_value(LoadValue::NoMatch, || None, Loader::Ts, &mut log);
        assert!(matches!(loaded, Ok(Loaded::NotFound)));
    }

    #[test]
    fn load_error_fails() {
        let mut log = Log::init();
        let loaded = loaded_from_value(
            LoadValue::Err(message(Kind::Err)),
            || unreachable!("a failed load reads no file"),
            Loader::Ts,
            &mut log,
        );
        assert!(loaded.is_err());
        assert_eq!(counts(&log), (1, 0, 1));
    }

    #[test]
    fn load_warning_reads_file() {
        let mut log = Log::init();
        let value = LoadValue::Err(message(Kind::Warn));
        let loaded = loaded_from_value(value, file, Loader::Ts, &mut log);
        assert!(is_file_source(&loaded));
        assert_eq!(counts(&log), (0, 1, 1));
    }
}
