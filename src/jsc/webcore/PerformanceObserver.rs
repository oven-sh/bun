//! https://w3c.github.io/performance-timeline/#the-performanceobserver-interface

use core::cell::{Cell, RefCell};
use std::rc::Rc;

use bun_sort::SortByNumber as _;

use super::active_object::{ActiveObject, OwnerContext};
use super::global_scope::GlobalScope;
use super::performance::Performance;
use super::performance_entry::{Name, PerformanceEntry};
use super::transfer_list::as_sequence;
use crate::bindgen::{
    Callable, JsHeap, JsLocal, JsPayload as _, JsScope, JsStructure, JsWrapper, Result,
};
use crate::generated_bindgen::global_scope::js_GlobalScope;
use crate::generated_bindgen::performance::{
    PerformanceEntryType as EntryType, PerformanceObserverInit, js_PerformanceObserver as js,
};
use crate::{BuiltinName, DOMExceptionCode, JSArray, JSObject, JsRef, Stopped, WeakDomContext};

#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct EntryTypes(u8);

impl EntryTypes {
    fn with(self, kind: EntryType) -> Self {
        Self(self.0 | 1 << kind as u32)
    }

    fn contains(self, kind: EntryType) -> bool {
        self.with(kind) == self
    }
}

/// The spec's observer type.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ObserverType {
    /// `observe({ entryTypes })`
    MultipleTypes,
    /// `observe({ type })`
    SingleType,
}

pub struct PerformanceObserver {
    context: OwnerContext,
    pub(crate) this_value: JsRef,
    queued: RefCell<Vec<Rc<PerformanceEntry>>>,
    observed: Cell<EntryTypes>,
    /// What [`Performance::register`] returned.
    registration: Cell<Option<u64>>,
    observer_type: Cell<ObserverType>,
}

/// What the JS object holds.
pub struct PerformanceObserverRef(Rc<PerformanceObserver>);

impl core::ops::Deref for PerformanceObserverRef {
    type Target = PerformanceObserver;
    #[inline]
    fn deref(&self) -> &PerformanceObserver {
        &self.0
    }
}

impl PerformanceObserverRef {
    pub(super) fn share(&self) -> Rc<PerformanceObserver> {
        Rc::clone(&self.0)
    }
}

pub(super) type Object<'a> = JsWrapper<'a, PerformanceObserverRef>;

impl ActiveObject for PerformanceObserver {
    /// The realm can outlive a `Bun.ModuleGraph`, and would keep it.
    fn stop(&self) {
        self.context.with_scope(|cx| {
            let this = self.this_value.try_get();
            if let Some(this) = this.and_then(|it| JsLocal::new(&cx.heap, it).as_wrapper()) {
                self.disconnect(this, &cx.heap);
            }
        });
    }
}

fn read_entry_types<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Option<EntryTypes>> {
    let names = options.get_named(cx, "entryTypes")?;
    if names.is_undefined() {
        return Ok(None);
    }
    let mut kinds = EntryTypes::default();
    as_sequence(&cx.heap, names)?.try_for_each(cx, |cx, name| {
        let name = name.to_atom_string(cx)?;
        kinds = EntryType::parse(&cx.heap, name).map_or(kinds, |it| kinds.with(it));
        Ok(())
    })?;
    Ok(Some(kinds))
}

fn read_type<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> Result<'a, Option<Name<'a>>> {
    let name = options.get(cx, BuiltinName::Type)?;
    if name.is_undefined() {
        return Ok(None);
    }
    Ok(Some(name.to_atom_string(cx)?))
}

impl PerformanceObserver {
    pub(super) fn queue_if_observed(
        &self,
        heap: &JsHeap<'_>,
        entry: &Rc<PerformanceEntry>,
    ) -> bool {
        let is_observed = self.observed.get().contains(entry.kind());
        if is_observed {
            let mut queued = self.queued.borrow_mut();
            if queued.is_empty() {
                self.keep_stores(heap);
            }
            queued.push(Rc::clone(entry));
        }
        is_observed
    }

    /// What `AsyncLocalStorage` holds when the first of `queued` is made.
    fn keep_stores(&self, heap: &JsHeap<'_>) {
        let this = self.this_value.try_get();
        let Some(this) = this.and_then(|it| JsLocal::new(heap, it).as_wrapper()) else {
            return;
        };
        match heap.async_local_stores() {
            Some(stores) => js::set_async_context(this, heap, stores),
            None => js::clear_async_context(this),
        }
    }

    pub(super) fn take_stores<'a>(this: Object<'a>, heap: &JsHeap<'a>) -> Option<JsLocal<'a>> {
        let stores = js::async_context(this, heap);
        js::clear_async_context(this);
        stores
    }

    pub(super) fn deliver<'a>(
        this: Object<'a>,
        cx: &mut JsScope<'a>,
    ) -> core::result::Result<(), Stopped> {
        let observer = this.payload_guard();
        let (context, mut entries) = (&observer.context, observer.queued.take());
        if entries.is_empty() || context.is_stopped() || context.is_js_execution_forbidden() {
            return Ok(());
        }
        let Some(callback) = js::callback(this, &cx.heap) else {
            return Ok(());
        };
        let Some(cx) = cx.in_realm_of(callback.upcast()) else {
            return Ok(());
        };
        if WeakDomContext::of_realm(&cx.heap).is_js_execution_forbidden() {
            return Ok(());
        }
        entries.sort_by_number(|it| it.chronological());
        let list = PerformanceObserverEntryList(entries).into_js(&cx.heap);
        let this = this.as_value();
        let arguments = [list.as_value().as_value(), this.as_value()];
        context.enter(cx, |cx| callback.call_or_report(cx, this, &arguments))?;
        Ok(())
    }

    fn refuse_change<'a>(&self, heap: &JsHeap<'a>, requested: ObserverType) -> Result<'a, ()> {
        if self.registration.get().is_some() && self.observer_type.get() != requested {
            return Err(heap.dom_exception(
                DOMExceptionCode::InvalidModificationError,
                format_args!("observer type can't be changed once registered"),
            ));
        }
        Ok(())
    }

    // ── bindings ──

    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, PerformanceObserverRef>,
        callback: JsLocal<'a, Callable>,
    ) -> Object<'a> {
        let observer = WeakDomContext::current(heap).create_active_object(|_, context| Self {
            context,
            this_value: JsRef::empty(),
            queued: RefCell::default(),
            observed: Cell::default(),
            registration: Cell::new(None),
            observer_type: Cell::new(ObserverType::MultipleTypes),
        });
        let this = structure.create(heap, PerformanceObserverRef(observer));
        this.set_js_ref_weak();
        js::set_callback(this, heap, callback);
        if let Some(performance) = Performance::of(heap) {
            js::set_performance(this, heap, performance);
        }
        this
    }

    pub(crate) fn observe<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        (init, options): (PerformanceObserverInit, JsLocal<'a>),
    ) -> Result<'a, ()> {
        let (kinds, kind) = match options.downcast::<JSObject>() {
            Some(options) => (read_entry_types(cx, options)?, read_type(cx, options)?),
            None => (None, None),
        };
        let heap = &cx.heap;
        let (kinds, buffered) = match (kinds, kind) {
            (Some(_), Some(_)) => {
                let message = "either entryTypes or type must be provided";
                return Err(heap.type_error(format_args!("{message}")));
            }
            (None, None) => {
                return Err(heap.type_error(format_args!("no type or entryTypes were provided")));
            }
            (Some(kinds), None) => {
                self.refuse_change(heap, ObserverType::MultipleTypes)?;
                if kinds == EntryTypes::default() {
                    return Ok(());
                }
                (kinds, None)
            }
            (None, Some(kind)) => {
                self.refuse_change(heap, ObserverType::SingleType)?;
                self.observer_type.set(ObserverType::SingleType);
                let Some(kind) = EntryType::parse(heap, kind) else {
                    return Ok(());
                };
                (
                    self.observed.get().with(kind),
                    init.buffered.then_some(kind),
                )
            }
        };
        let Some(performance) = js::performance(this, heap) else {
            return Ok(());
        };
        if self.registration.get().is_none() {
            let id = Performance::register(performance, heap, this)?;
            self.registration.set(Some(id));
        }
        self.observed.set(kinds);
        if buffered.is_some() {
            (performance.payload_guard()).with_entries(buffered, None, |entries| {
                self.queued
                    .borrow_mut()
                    .extend(entries.into_iter().cloned());
            });
            Self::deliver(this, cx)?;
        }
        Ok(())
    }

    pub(crate) fn disconnect<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>) {
        if let Some(id) = self.registration.take()
            && let Some(performance) = js::performance(this, heap)
        {
            Performance::unregister(performance, heap, id);
        }
        self.queued.take();
        js::clear_async_context(this);
        self.observed.take();
    }

    pub(crate) fn take_records<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        PerformanceEntry::create_array(this.realm(heap), &self.queued.take())
    }

    pub(crate) fn get_supported_entry_types<'a>(
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let scope = GlobalScope::of(heap);
        if let Some(names) = js_GlobalScope::supported_entry_types(scope, heap) {
            return Ok(names);
        }
        let kinds = [EntryType::Mark, EntryType::Measure, EntryType::Resource];
        let names = heap.create_array(kinds, |heap, it| it.to_js(heap))?;
        names.freeze(heap)?;
        js_GlobalScope::set_supported_entry_types(scope, heap, names);
        Ok(names)
    }
}

/// In chronological order.
pub struct PerformanceObserverEntryList(Vec<Rc<PerformanceEntry>>);

type List<'a> = JsWrapper<'a, PerformanceObserverEntryList>;

impl PerformanceObserverEntryList {
    fn list<'a>(
        &self,
        this: List<'a>,
        heap: &JsHeap<'a>,
        kind: Option<Name<'a>>,
        name: Option<Name<'a>>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let (kind, name) = (
            kind.map(|it| EntryType::parse(heap, it)),
            name.map(Name::atom),
        );
        let entries = self.0.iter().filter(|entry| {
            kind.is_none_or(|it| it == Some(entry.kind()))
                && name.is_none_or(|it| it == entry.atom())
        });
        PerformanceEntry::create_array(this.realm(heap), entries)
    }

    pub(crate) fn get_entries<'a>(
        &self,
        this: List<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        PerformanceEntry::create_array(this.realm(heap), &self.0)
    }

    pub(crate) fn get_entries_by_type<'a>(
        &self,
        this: List<'a>,
        heap: &JsHeap<'a>,
        kind: Name<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        self.list(this, heap, Some(kind), None)
    }

    pub(crate) fn get_entries_by_name<'a>(
        &self,
        this: List<'a>,
        heap: &JsHeap<'a>,
        name: Name<'a>,
        kind: Option<Name<'a>>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        self.list(this, heap, kind, Some(name))
    }
}
