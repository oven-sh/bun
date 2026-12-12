//! https://w3c.github.io/performance-timeline/#the-performanceentry-interface and its subclasses

use std::rc::Rc;

use bun_core::WTFString;

use super::performance::Performance;
use super::structured_clone::{Message, Purpose};
use super::transfer_list::type_error;
use crate::bindgen::{
    IntoError as _, JsHeap, JsLocal, JsNewTarget, JsScope, JsWrapper, Result, to_js,
};
use crate::generated_bindgen::performance::{
    PerformanceEntryJSON, PerformanceEntryType as EntryType, PerformanceMarkOptions,
    UserTimingJSON, js_PerformanceEntry as js, js_PerformanceMark, js_PerformanceMeasure,
};
use crate::js_object::Inherited;
use crate::js_ref::JsCellRefExt as _;
use crate::{BuiltinName, JSArray, JSAtomString, JSObject, JSString, JsCell, JsRef, StringBuilder};

pub struct PerformanceEntry {
    pub(crate) this_value: JsCell<JsRef>,
    /// An atom.
    name: WTFString,
    kind: EntryType,
    start_time: f64,
    duration: f64,
    detail: Detail,
}

/// What the JS object holds.
pub struct PerformanceEntryRef(Rc<PerformanceEntry>);

impl core::ops::Deref for PerformanceEntryRef {
    type Target = PerformanceEntry;
    #[inline]
    fn deref(&self) -> &PerformanceEntry {
        &self.0
    }
}

pub(super) type Object<'a> = JsWrapper<'a, PerformanceEntryRef>;
pub(super) type Name<'a> = JsLocal<'a, JSAtomString>;
type Detail = Option<Box<Message>>;

impl EntryType {
    pub(super) fn parse<'a>(heap: &JsHeap<'a>, name: Name<'a>) -> Option<Self> {
        [Self::Mark, Self::Measure, Self::Resource, Self::Navigation]
            .into_iter()
            .find(|it| it.to_js_string(heap).atom() == name.atom())
    }
}

fn clone_detail<'a>(cx: &mut JsScope<'a>, detail: JsLocal<'a>) -> Result<'a, Detail> {
    if detail.is_undefined_or_null() {
        return Ok(None);
    }
    let mut message = Box::new(Message::empty());
    (message.write(cx, detail, Purpose::COPY, None))
        .map_err(|failure| failure.into_error(&cx.heap))?;
    Ok(Some(message))
}

impl PerformanceEntry {
    fn new(name: Name<'_>, kind: EntryType, start: f64, end: f64, detail: Detail) -> Rc<Self> {
        Rc::new(Self {
            this_value: JsCell::new(JsRef::empty()),
            name: name.to_atom(),
            kind,
            start_time: start,
            duration: end - start,
            detail,
        })
    }

    pub(super) fn new_mark<'a>(
        cx: &mut JsScope<'a>,
        name: Name<'a>,
        options: &PerformanceMarkOptions<'a>,
    ) -> Result<'a, Rc<Self>> {
        let time = options.start_time.unwrap_or_else(Performance::now);
        if time < 0.0 {
            return Err(type_error(&cx.heap));
        }
        let detail = clone_detail(cx, options.detail)?;
        Ok(Self::new(name, EntryType::Mark, time, time, detail))
    }

    pub(super) fn new_measure<'a>(
        cx: &mut JsScope<'a>,
        name: Name<'a>,
        start: f64,
        end: f64,
        detail: JsLocal<'a>,
    ) -> Result<'a, Rc<Self>> {
        let detail = clone_detail(cx, detail)?;
        Ok(Self::new(name, EntryType::Measure, start, end, detail))
    }

    pub(super) fn kind(&self) -> EntryType {
        self.kind
    }

    /// As [`JsLocal::atom`].
    pub(super) fn atom(&self) -> usize {
        self.name.get() as usize
    }

    /// A number that is ordered as the start time is.
    pub(super) fn chronological(&self) -> u64 {
        const SIGN: u64 = 1 << 63;
        // There is no -0 after the addition.
        let bits = (self.start_time + 0.0).to_bits();
        if bits & SIGN == 0 { bits | SIGN } else { !bits }
    }

    pub(super) fn memory_cost(&self) -> usize {
        let detail = self.detail.as_ref().map_or(0, |it| it.memory_cost());
        size_of::<Self>() + self.name.byte_length() + detail
    }

    fn create_object<'a>(this: Rc<Self>, realm: &JsHeap<'a>) -> Object<'a> {
        let (kind, this) = (this.kind, PerformanceEntryRef(this));
        let object = if kind == EntryType::Mark {
            js_PerformanceMark::create(realm, this, PerformanceMark).base()
        } else {
            js_PerformanceMeasure::create(realm, this, PerformanceMeasure).base()
        };
        object.set_js_ref_weak();
        object
    }

    /// For an entry that has just been created with `name`.
    pub(super) fn create_first_object<'a>(
        this: Rc<Self>,
        realm: &JsHeap<'a>,
        name: Name<'a>,
    ) -> Object<'a> {
        let object = Self::create_object(this, realm);
        js::set_name(object, realm, name.upcast());
        object
    }

    /// The object of an entry is made again if it has been collected.
    pub(super) fn create_array<'a, 'e>(
        realm: &JsHeap<'a>,
        entries: impl IntoIterator<Item = &'e Rc<Self>>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        realm.create_array(entries, |realm, it| match it.this_value.try_get() {
            Some(object) => Ok(JsLocal::new(realm, object)),
            None => to_js::any(realm, Self::create_object(Rc::clone(it), realm)),
        })
    }

    fn detail<'a>(this: Object<'a>, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        let _locker = crate::js_threads::Locker::cell(this.to_js());
        if let Some(detail) = js::detail(this, heap) {
            return Ok(detail);
        }
        let detail = match &this.payload_guard().detail {
            Some(detail) => (detail.read(heap)).map_err(|failure| failure.into_error(heap))?,
            None => JsLocal::NULL,
        };
        js::set_detail(this, heap, detail);
        Ok(detail)
    }

    fn to_json_with_detail<'a>(this: Object<'a>, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        let entry = this.payload_guard();
        UserTimingJSON {
            name: entry.get_name(this, heap)?,
            entry_type: entry.kind,
            start_time: entry.start_time,
            duration: entry.duration,
            detail: Self::detail(this, heap)?,
        }
        .into_js(heap)
    }

    // ── bindings ──

    pub(crate) fn get_name<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSString>> {
        if let Some(name) = js::name(this, heap) {
            return Ok(name);
        }
        let name = heap.create_string(bun_core::String::from_wtf(self.name.clone()))?;
        js::set_name(this, heap, name);
        Ok(name)
    }

    pub(crate) fn get_entry_type(&self, _: &JsHeap<'_>) -> EntryType {
        self.kind
    }

    pub(crate) fn get_start_time(&self) -> f64 {
        self.start_time
    }

    pub(crate) fn get_duration(&self) -> f64 {
        self.duration
    }

    pub(crate) fn to_json<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        PerformanceEntryJSON {
            name: self.get_name(this, heap)?,
            entry_type: self.kind,
            start_time: self.start_time,
            duration: self.duration,
        }
        .into_js(heap)
    }

    /// As in Node's lib/internal/perf/performance_entry.js. The entries of `node:perf_hooks` inherit it.
    pub(crate) fn inspect_custom<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        depth: JsLocal<'a>,
        options: JsLocal<'a>,
        inspect: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let is_too_deep = depth.to_js().to_number(cx.global())? < 0.0;
        let Some(entry) = this.downcast::<JSObject>().filter(|_| !is_too_deep) else {
            return Ok(this);
        };
        let mut name = JsLocal::UNDEFINED;
        if let Some(class) = entry.get_named(cx, "constructor")?.downcast::<JSObject>() {
            // `console.log` calls it on a prototype too.
            if class.get_named(cx, "prototype")?.to_js() == this.to_js() {
                return Ok(this);
            }
            name = class.get(cx, BuiltinName::name)?;
        }
        let name = name.to_js().to_bun_string(cx.global())?;
        let inspect = match inspect.as_callable() {
            Some(inspect) => inspect,
            None => cx.util_inspect_function()?,
        };

        let mut inner_depth = JsLocal::NULL;
        let inner_options = match options.downcast::<JSObject>() {
            None => cx.heap.create_empty_object(),
            Some(options) => {
                let copy = options.copy_enumerable_properties(cx, Inherited::Exclude)?;
                let depth = options.get_named(cx, "depth")?;
                if !depth.is_undefined_or_null() {
                    inner_depth = JsLocal::number(depth.to_js().to_number(cx.global())? - 1.0);
                }
                copy
            }
        };
        (inner_options.to_js()).put(cx.global(), b"depth", inner_depth.to_js());

        let Some(to_json) = entry.get_named(cx, "toJSON")?.as_callable() else {
            return Err((cx.heap).type_error(format_args!("this.toJSON is not a function")));
        };
        let arguments = [to_json.call(cx, entry, &[])?, inner_options.as_value()];
        let inspected = inspect.call(cx, JsLocal::UNDEFINED, &arguments)?.to_js();
        let mut text = StringBuilder::init();
        text.append_string(&name);
        text.append_lchar(b' ');
        text.append_string(&inspected.to_bun_string(cx.global())?);
        let text = text.to_string(cx.global())?;
        Ok(JsLocal::new(&cx.heap, text))
    }
}

/// https://w3c.github.io/user-timing/#performancemark
pub struct PerformanceMark;

impl PerformanceMark {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        name: Name<'a>,
        options: &PerformanceMarkOptions<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let entry = PerformanceEntry::new_mark(cx, name, options)?;
        let structure = new_target.structure(cx)?;
        let this = structure.create(&cx.heap, (PerformanceEntryRef(entry), Self));
        js::set_name(this.base(), &cx.heap, name.upcast());
        Ok(this)
    }

    pub(crate) fn get_detail<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        PerformanceEntry::detail(this.base(), heap)
    }

    pub(crate) fn to_json<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        PerformanceEntry::to_json_with_detail(this.base(), heap)
    }
}

/// https://w3c.github.io/user-timing/#performancemeasure
pub struct PerformanceMeasure;

impl PerformanceMeasure {
    pub(crate) fn get_detail<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        PerformanceEntry::detail(this.base(), heap)
    }

    pub(crate) fn to_json<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        PerformanceEntry::to_json_with_detail(this.base(), heap)
    }
}

/// Nothing makes one.
pub enum PerformanceResourceTiming {}

impl PerformanceResourceTiming {
    pub(crate) fn get_never<T>(&self) -> T {
        match *self {}
    }

    pub(crate) fn get_server_timing<'a>(&self, _: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
        match *self {}
    }

    pub(crate) fn to_json<'a>(&self, _: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSObject>> {
        match *self {}
    }
}

/// Nothing makes one.
pub enum PerformanceServerTiming {}

impl PerformanceServerTiming {
    pub(crate) fn get_never<T>(&self) -> T {
        match *self {}
    }

    pub(crate) fn to_json<'a>(&self, _: &JsHeap<'a>) -> JsLocal<'a, JSObject> {
        match *self {}
    }
}
