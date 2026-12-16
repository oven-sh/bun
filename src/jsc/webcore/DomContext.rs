//! What script runs in: a realm, or a `Bun.ModuleGraph` in one.

use core::cell::{Cell, RefCell};
use core::ptr::NonNull;
use core::sync::atomic::{AtomicU32, Ordering};
use std::rc::{Rc, Weak};
use std::sync::LazyLock;

use bun_collections::ArrayHashMap;
use bun_event_loop::{BoxedTask, ContextId, Task, TaskTag, task_tag};
use bun_threading::Guarded;

use super::GlobalScope;
use super::active_object::ActiveObjects;
use crate::bindgen::{JsHeap, JsLocal, JsScope, WeakRealm, WeakValue};
use crate::cpp_task::CppTask;
use crate::event_loop::EventLoopKeepAlive;
use crate::generated_bindgen::dom_context::cpp_DomContext as cpp;
use crate::virtual_machine::{GraphContext, VirtualMachine};
use crate::{
    EnsureStillAlive, JSGlobalObject, JSObject, JsResult, ScriptExecutionStatus, VmHandle,
};

/// The global object or the graph holds it, and so does a task that has yet to stop it.
pub struct DomContext {
    identifier: Cell<u32>,
    kind: Kind,
    active_objects: ActiveObjects,
    keep_alive_until_stopped: EventLoopKeepAlive,
    keep_alive_of_global_scope: EventLoopKeepAlive,
}

enum Kind {
    Realm(Realm),
    Graph(Graph),
}

struct Realm {
    global: WeakRealm,
    /// The heap can be gone, too.
    is_destroyed: Cell<bool>,
}

struct Graph {
    native_work: GraphContext,
    realm: Rc<DomContext>,
    object: RefCell<Option<WeakValue>>,
    /// Those of the graphs that its script has made.
    owned: RefCell<Vec<Weak<DomContext>>>,
    /// Its active objects stop a task later.
    did_stop: Cell<bool>,
}

const MAIN_THREAD: u32 = 1;
/// In place of an identifier: it gets a new one.
const OF_MACROS: u32 = i32::MAX.cast_unsigned();

static LAST_IDENTIFIER: AtomicU32 = AtomicU32::new(MAIN_THREAD);

/// What other threads know of a realm.
struct Registered {
    vm: VmHandle,
    is_terminating: bool,
}

static REALMS: LazyLock<Guarded<ArrayHashMap<u32, Registered>>> = LazyLock::new(Guarded::default);

fn heap_of_thread<'vm>() -> &'vm JsHeap<'vm> {
    JsHeap::from_global(VirtualMachine::get().global())
}

impl DomContext {
    fn new(identifier: u32, kind: Kind) -> Self {
        Self {
            identifier: Cell::new(identifier),
            kind,
            active_objects: ActiveObjects::default(),
            keep_alive_until_stopped: EventLoopKeepAlive::default(),
            keep_alive_of_global_scope: EventLoopKeepAlive::default(),
        }
    }

    #[inline]
    pub(crate) fn current(heap: &JsHeap<'_>) -> Rc<Self> {
        cpp::current(heap)
    }

    #[inline]
    pub(crate) fn of_realm(heap: &JsHeap<'_>) -> Rc<Self> {
        cpp::of_realm(heap)
    }

    #[inline]
    fn graph(&self) -> Option<&Graph> {
        match &self.kind {
            Kind::Realm(_) => None,
            Kind::Graph(graph) => Some(graph),
        }
    }

    #[inline]
    fn global(&self) -> Option<&WeakRealm> {
        match &self.graph().map_or(self, |it| &it.realm).kind {
            Kind::Realm(realm) if !realm.is_destroyed.get() => Some(&realm.global),
            _ => None,
        }
    }

    #[inline]
    fn realm<'h, 'a>(&self, heap: &'h JsHeap<'a>) -> Option<&'h JsHeap<'a>> {
        self.global()?.realm(heap)
    }

    fn module_graph<'a>(&self, heap: &JsHeap<'a>) -> Option<JsLocal<'a>> {
        self.graph()?.object.borrow().as_ref()?.get(heap)
    }

    /// What owns the servers, sockets and timers of a graph. Those of a realm belong to the VM.
    #[inline]
    pub(crate) fn native_work(&self) -> Option<&GraphContext> {
        Some(&self.graph()?.native_work)
    }

    pub(crate) fn identifier(&self) -> u32 {
        self.identifier.get()
    }

    /// `None` from the moment that it is found dead.
    pub(crate) fn global_object(&self) -> Option<NonNull<JSGlobalObject>> {
        Some(NonNull::from(self.realm(heap_of_thread())?).cast())
    }

    pub(crate) fn is_main_thread(&self) -> bool {
        self.graph().map_or(self, |it| &it.realm).identifier() == MAIN_THREAD
    }

    pub(crate) fn is_for_module_graph(&self) -> bool {
        self.graph().is_some()
    }

    #[inline]
    fn did_stop(&self) -> bool {
        self.graph().is_some_and(|it| it.did_stop.get())
    }

    pub(crate) fn is_stopped(&self) -> bool {
        self.did_stop() || self.active_objects.has_stopped()
    }

    #[inline]
    pub(crate) fn is_js_execution_forbidden(&self) -> bool {
        let vm = VirtualMachine::get();
        self.did_stop()
            || (self.realm(JsHeap::from_global(vm.global()))).is_none_or(cpp::is_realm_retired)
            || !vm.script_allowed()
            || vm.jsc_vm().execution_forbidden()
    }

    fn stop_active_objects(&self) {
        self.active_objects.stop();
        self.keep_alive_until_stopped.set_active(false);
    }

    // ── tasks of C++ ──

    pub(crate) fn generate_identifier() -> u32 {
        LAST_IDENTIFIER
            .fetch_add(1, Ordering::Relaxed)
            .wrapping_add(1)
    }

    /// Whether there is such a realm.
    pub(crate) fn exists(identifier: u32) -> bool {
        REALMS.lock().contains(&identifier)
    }

    pub(crate) fn post_task_to(identifier: u32, task: CppTask) -> bool {
        let vm = (REALMS.lock().get(&identifier))
            .filter(|it| !it.is_terminating)
            .map(|it| it.vm.clone());
        vm.map(|it| drop(it.post::<CppTask>(task))).is_some()
    }

    /// On the thread of the realm it runs at once.
    pub(crate) fn ensure_on_context_thread(identifier: u32, task: CppTask) -> bool {
        let Some(target) = REALMS.lock().get(&identifier).map(|it| it.vm.clone()) else {
            return false;
        };
        match VirtualMachine::get_or_null().filter(|vm| *vm.handle_ref() == target) {
            Some(vm) => task.run_for_cpp(vm.global()),
            None => drop(target.post::<CppTask>(task)),
        }
        true
    }

    pub(crate) fn post_task(&self, task: CppTask) {
        VirtualMachine::get().enqueue_task(Task::new::<CppTask>(task));
    }

    /// I/O and timers have a turn first.
    pub(crate) fn post_task_after_yield(&self, task: CppTask) {
        (VirtualMachine::get().event_loop()).enqueue_task_after_yield(Task::new::<CppTask>(task));
    }

    // ── a realm ──

    pub(crate) fn create_for_realm(realm: &JsHeap<'_>, identifier: u32) -> Rc<Self> {
        let identifier = match identifier {
            OF_MACROS => Self::generate_identifier(),
            identifier => identifier,
        };
        let vm = VirtualMachine::get();
        let registered = Registered {
            vm: vm.handle(),
            is_terminating: false,
        };
        let replaced = REALMS.lock().insert(identifier, registered);
        debug_assert!(replaced.is_none());
        let kind = Kind::Realm(Realm {
            global: realm.downgrade_realm(),
            is_destroyed: Cell::new(false),
        });
        let this = Rc::new(Self::new(identifier, kind));
        // Skips the first realm, which precedes `root_context.bind`, and the realms that inherit its identifier.
        let root_context_id = vm.root_context().id();
        if root_context_id != ContextId::NONE && root_context_id != ContextId::from_raw(identifier)
        {
            vm.add_non_default_realm(realm, WeakDomContext(Rc::downgrade(&this)));
        }
        this
    }

    /// For the realm that `bun test --isolate` puts in its place. This one gets another.
    pub(crate) fn give_up_identifier(&self) -> u32 {
        let (new, mut realms) = (Self::generate_identifier(), REALMS.lock());
        let old = self.identifier.replace(new);
        if let Some((_, registered)) = realms.fetch_swap_remove(&old) {
            realms.insert(new, registered);
        }
        old
    }

    /// Not a fence: who has looked it up already still posts, and the handle of the VM deals with that.
    pub(crate) fn mark_terminating(&self) {
        if let Some(registered) = REALMS.lock().get_mut(&self.identifier()) {
            registered.is_terminating = true;
        }
    }

    /// Before the VM is torn down, and when a VM that goes on retires the realm.
    pub(crate) fn prepare_for_destruction(&self, heap: &JsHeap<'_>) {
        self.stop_active_objects();
        if let Some(realm) = self.realm(heap) {
            GlobalScope::remove_all_event_listeners(realm);
        }
    }

    pub(crate) fn global_object_destroyed(&self) {
        let registered = REALMS.lock().fetch_swap_remove(&self.identifier());
        debug_assert!(registered.is_some());
        if let Kind::Realm(realm) = &self.kind {
            realm.is_destroyed.set(true);
        }
        self.keep_alive_of_global_scope.set_active(false);
    }

    // ── a graph ──

    pub(crate) fn create_for_module_graph(self: &Rc<Self>) -> Rc<Self> {
        debug_assert!(!self.is_for_module_graph());
        let identifier = Self::generate_identifier();
        Rc::new_cyclic(|this| {
            let (this, id) = (Weak::clone(this), ContextId::from_raw(identifier));
            let graph = Graph {
                realm: Rc::clone(self),
                object: RefCell::new(None),
                native_work: VirtualMachine::get().create_graph_context(WeakDomContext(this), id),
                owned: RefCell::default(),
                did_stop: Cell::new(false),
            };
            Self::new(identifier, Kind::Graph(graph))
        })
    }

    pub(crate) fn set_module_graph<'a>(&self, _: &JsHeap<'a>, object: JsLocal<'a>) {
        if let Some(graph) = self.graph() {
            graph.object.replace(Some(WeakValue::new(object)));
        }
    }

    /// `made` stops with this one.
    pub(crate) fn own_graph_context(&self, cx: &mut JsScope<'_>, made: &Rc<Self>) {
        let Some(graph) = self.graph() else { return };
        let mut owned = graph.owned.borrow_mut();
        if owned.len() == owned.capacity() {
            owned.retain(|it| it.strong_count() > 0);
        }
        owned.push(Rc::downgrade(made));
        drop(owned);
        if self.is_stopped() {
            made.stop(cx);
        }
    }

    /// Everything that it owns stops, for good. The realm goes on.
    pub(crate) fn stop(self: &Rc<Self>, cx: &mut JsScope<'_>) {
        let mut visits = Vec::new();
        self.begin_to_stop(&mut visits);
        while let Some(visit) = visits.pop() {
            match visit {
                Visit::Begin(made) => {
                    if let Some(object) = made.module_graph(&cx.heap) {
                        cpp::clear_registry_of_module_graph(&cx.heap, object);
                    }
                    made.begin_to_stop(&mut visits);
                }
                Visit::End {
                    context,
                    had_stopped,
                } => {
                    // Not under the script that is disposing. Nothing reaches their listeners from here on.
                    if !had_stopped {
                        context.queue(Step::StopActiveObjects);
                    }
                    if !Rc::ptr_eq(&context, self)
                        && let Some(object) = context.module_graph(&cx.heap)
                    {
                        cpp::clear_require_cache_of_module_graph(cx, object);
                    }
                }
            }
        }
    }

    fn begin_to_stop(self: &Rc<Self>, visits: &mut Vec<Visit>) {
        let Some(graph) = self.graph() else { return };
        visits.push(Visit::End {
            context: Rc::clone(self),
            had_stopped: graph.did_stop.replace(true),
        });
        graph.native_work.stop();
        cpp::close_databases_of_module_graph(self.identifier());
        let owned = graph.owned.borrow();
        visits.extend((owned.iter().rev().filter_map(Weak::upgrade)).map(Visit::Begin));
    }

    /// The collector is sweeping.
    pub(crate) fn module_graph_destroyed(self: &Rc<Self>) {
        if let Some(graph) = self.graph() {
            graph.object.take();
        }
        if !self.is_stopped() {
            self.queue(Step::Stop);
        }
    }

    pub(crate) fn is_module_graph_live(identifier: u32) -> bool {
        let id = ContextId::from_raw(identifier);
        (VirtualMachine::get().graph_context(id)).is_some_and(|it| !it.dom_context().is_stopped())
    }

    /// The graph with which a database that is being opened is closed, or 0.
    pub(crate) fn owner_of_sqlite_database(heap: &JsHeap<'_>) -> u32 {
        let context = Self::current(heap);
        if !context.is_for_module_graph() {
            return 0;
        }
        if context.is_stopped() {
            context.queue(Step::CloseDatabases);
        }
        context.identifier()
    }

    fn queue(self: &Rc<Self>, step: Step) {
        let context = Rc::clone(self);
        let task = Box::new(DomContextTask { context, step });
        VirtualMachine::get().enqueue_task(Task::from_boxed(task));
    }
}

/// Graphs that were made by graphs can be nested deeper than the stack allows.
enum Visit {
    Begin(Rc<DomContext>),
    End {
        context: Rc<DomContext>,
        had_stopped: bool,
    },
}

enum Step {
    Stop,
    StopActiveObjects,
    CloseDatabases,
}

pub struct DomContextTask {
    context: Rc<DomContext>,
    step: Step,
}

impl BoxedTask for DomContextTask {
    const TAG: TaskTag = task_tag::DomContext;
    fn release_unrun(self: Box<Self>) {}
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl DomContextTask {
    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let Self { context, step } = self;
        crate::call_check_slow(global, || match step {
            Step::Stop => JsScope::of(global, |cx| context.stop(cx)),
            Step::StopActiveObjects => context.stop_active_objects(),
            Step::CloseDatabases => cpp::close_databases_of_module_graph(context.identifier()),
        })
    }
}

/// For what script made in a context, and can outlive it.
#[derive(Clone, Default)]
pub struct WeakDomContext(Weak<DomContext>);

/// The async context to put back in a realm.
pub(crate) struct Entered<'a> {
    pub(crate) realm: JsLocal<'a, JSObject>,
    pub(crate) previous: Option<JsLocal<'a>>,
}

impl WeakDomContext {
    #[inline]
    pub fn current(heap: &JsHeap<'_>) -> Self {
        Self(Rc::downgrade(&DomContext::current(heap)))
    }

    #[inline]
    pub fn of_realm(heap: &JsHeap<'_>) -> Self {
        Self(Rc::downgrade(&DomContext::of_realm(heap)))
    }

    #[inline]
    fn with<R>(&self, f: impl FnOnce(&DomContext) -> R) -> Option<R> {
        Some(f(&*self.0.upgrade()?))
    }

    #[inline]
    pub fn is_destroyed(&self) -> bool {
        self.0.strong_count() == 0
    }

    #[inline]
    pub fn is_js_execution_forbidden(&self) -> bool {
        self.with(DomContext::is_js_execution_forbidden) != Some(false)
    }

    /// From the moment a `Bun.ModuleGraph` is disposed.
    pub fn is_stopped(&self) -> bool {
        self.with(DomContext::is_stopped) != Some(false)
    }

    /// A turn of the event loop after a `Bun.ModuleGraph` is disposed.
    pub fn has_stopped_active_objects(&self) -> bool {
        self.with(|it| it.active_objects.has_stopped()) != Some(false)
    }

    pub(crate) fn stop_active_objects(&self) {
        self.with(DomContext::stop_active_objects);
    }

    pub fn is_for_module_graph(&self) -> bool {
        self.with(DomContext::is_for_module_graph) == Some(true)
    }

    /// Whether script can run in its global object.
    #[inline]
    pub fn is_realm_running(&self) -> bool {
        let vm = VirtualMachine::get();
        (self.realm(JsHeap::from_global(vm.global()))).is_some_and(|it| !cpp::is_realm_retired(it))
            && vm.script_execution_status() == ScriptExecutionStatus::Running
    }

    /// That of the [`ScriptExecutionContext`](crate::ScriptExecutionContext) that owns its native work.
    pub fn id(&self) -> Option<ContextId> {
        self.with(|it| match it.native_work() {
            Some(native_work) => native_work.id(),
            None => VirtualMachine::get().root_context().id(),
        })
    }

    pub(super) fn with_active_objects<R>(&self, f: impl FnOnce(&ActiveObjects) -> R) -> Option<R> {
        self.with(|it| f(&it.active_objects))
    }

    /// For an active object that is collected while it keeps the event loop alive.
    pub(super) fn keep_event_loop_alive_until_stopped(&self) {
        self.with(|it| (it.keep_alive_until_stopped).set_active(!it.active_objects.has_stopped()));
    }

    pub(super) fn set_global_scope_awaits_messages(&self, awaits_messages: bool) {
        self.with(|it| it.keep_alive_of_global_scope.set_active(awaits_messages));
    }

    /// `heap`, to allocate with the global object of the context.
    #[inline]
    pub fn realm<'h, 'a>(&self, heap: &'h JsHeap<'a>) -> Option<&'h JsHeap<'a>> {
        self.with(|it| it.realm(heap))?
    }

    /// As [`WeakRealm::live_global_object`].
    pub(crate) fn live_global_object<'a>(
        &self,
        vm: &'a VirtualMachine,
    ) -> Option<&'a JSGlobalObject> {
        self.with(|it| it.global()?.live_global_object(vm))?
    }

    /// For native code that the event loop called. `None` if the global object is gone.
    pub fn with_scope<R>(&self, f: impl for<'a> FnOnce(&mut JsScope<'a>) -> R) -> Option<R> {
        JsScope::of(VirtualMachine::get().global(), |cx| {
            let realm = self.realm(&cx.heap)?.global_object_value();
            let _alive = EnsureStillAlive(realm.to_js());
            Some(f(cx.in_realm_of(realm)?))
        })
    }

    /// `None` if there is nothing to enter any more.
    pub(crate) fn make_current<'a>(&self, heap: &JsHeap<'a>) -> Option<Entered<'a>> {
        self.with(|it| {
            let (realm, graph) = (it.realm(heap)?, it.module_graph(heap));
            (graph.is_some() == it.is_for_module_graph()).then(|| Entered {
                realm: realm.global_object_value(),
                previous: cpp::enter_module_graph(realm, graph),
            })
        })?
    }

    /// What `f` calls runs in this context, whoever the caller is.
    #[inline]
    pub fn enter<'a, R>(&self, cx: &mut JsScope<'a>, f: impl FnOnce(&mut JsScope<'a>) -> R) -> R {
        let has_graphs = VirtualMachine::get().has_module_graphs();
        let entered = has_graphs.then(|| self.make_current(&cx.heap)).flatten();
        let result = f(cx);
        if let Some(Entered { realm, previous }) = entered
            && let Some(previous) = previous
            && let Some(realm) = cx.in_realm_of(realm)
        {
            cpp::leave_module_graph(&realm.heap, previous);
        }
        result
    }
}
