//! <https://xhr.spec.whatwg.org/#interface-formdata>
#![forbid(unsafe_code)]

use core::cell::{Cell, Ref, RefCell};

use bun_alloc::{AllocError, BabyVec};
use bun_collections::smallvec::SmallVec;
use bun_core::node_module_flags::pretends_to_be_node;
use bun_core::{String, WTFString, WTFStringImplExt as _};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result, WeakObject};
use bun_jsc::webcore::ReportedSize;
use bun_jsc::webcore::webidl::{self, IterationKind, Removed, StringType};
use bun_jsc::webcore_types::BlobInterface;
use bun_jsc::{JSArray, JSGlobalObject, JSObject, JSString, JSValue, JsResult, PreparedString};
use bun_ptr::{CellExt as _, CellRefCounted, RefPtr};

use super::blob::{Blob, BlobExt as _, RefCountedBlob, create_file};
use crate::generated_bindgen::blob::js_Blob;
use crate::generated_bindgen::form_data::js_FormDataIterator;

type Text<'a> = JsLocal<'a, JSString>;

#[derive(CellRefCounted)]
pub(crate) struct File {
    ref_count: Cell<u32>,
    pub(crate) blob: RefPtr<RefCountedBlob>,
    pub(crate) name: WTFString,
    /// The entry is the same object for as long as JavaScript has it.
    object: Cell<Option<WeakObject>>,
}

const _: () = assert!(size_of::<File>() == 32);

const SIZE_OF_FILE: usize = size_of::<File>() + size_of::<RefCountedBlob>();

impl File {
    fn new(
        blob: RefPtr<RefCountedBlob>,
        name: WTFString,
        object: Option<WeakObject>,
    ) -> RefPtr<Self> {
        RefPtr::new(Self {
            ref_count: Cell::new(1),
            blob,
            name,
            object: Cell::new(object),
        })
    }

    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        if let Some(object) = self.object.read(|it| it.as_ref()?.get(heap)) {
            return object.as_value();
        }
        let blob = self.blob.dupe();
        blob.interface.set(BlobInterface::File);
        if self.name.length() > 0 {
            // `self.blob` has the old name too, so this does not release it.
            blob.name.set(String::from_wtf(self.name.clone()));
        }
        let object = create_file(heap, blob);
        self.object.set(Some(object.downgrade()));
        object.as_value()
    }
}

#[derive(Clone)]
pub(crate) enum Value {
    String(WTFString),
    File(RefPtr<File>),
}

enum PreparedValue<'a> {
    String(PreparedString<'a>),
    File(RefPtr<File>),
}

impl Value {
    pub(crate) fn file(blob: Blob, name: WTFString) -> Self {
        Self::File(File::new(Blob::new(blob), name, None))
    }

    fn convert<'a>(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        filename: Option<JsLocal<'a>>,
    ) -> Result<'a, Self> {
        let Some(blob) = js_Blob::from_js(&value.to_js()).map(|it| Blob::new(it.dupe())) else {
            if filename.is_some() {
                let message = format_args!("Expected argument to be a Blob.");
                return Err(cx.heap.type_error(message));
            }
            return Ok(Self::String(StringType::Usv.convert(cx, value)?));
        };
        let (name, object) = match filename.filter(|it| !it.is_undefined()) {
            Some(filename) => (StringType::Usv.convert(cx, filename)?, None),
            None => {
                let is_file = blob.interface.get() == BlobInterface::File;
                let mut name = blob.get_name_string().map_or(String::EMPTY, Clone::clone);
                // https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#create-an-entry
                if name.is_empty() && !is_file && pretends_to_be_node() {
                    name = String::static_("blob");
                }
                let object = value.downcast::<JSObject>().filter(|_| is_file);
                let object = object.map(JsLocal::downgrade);
                (WTFString::try_from_string(name)?.into_well_formed(), object)
            }
        };
        Ok(Self::File(File::new(blob, name, object)))
    }

    fn into_js<'a>(self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        match self {
            Self::String(string) => heap.adopt_string(string).as_value(),
            Self::File(file) => file.to_js(heap),
        }
    }

    fn prepare<'a>(&self, heap: &JsHeap<'a>) -> PreparedValue<'a> {
        match self {
            Self::String(string) => PreparedValue::String(heap.prepare_string_with_cache(string)),
            Self::File(file) => PreparedValue::File(RefPtr::clone(file)),
        }
    }
}

impl<'a> PreparedValue<'a> {
    fn finish(self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        match self {
            Self::String(string) => string.finish(heap).as_value(),
            Self::File(file) => file.to_js(heap),
        }
    }
}

pub(crate) type Entry = (WTFString, Value);

#[inline]
fn size_of_content((name, value): &Entry, size_of_string: impl Fn(&WTFString) -> usize) -> usize {
    size_of_string(name)
        + match value {
            Value::String(string) => size_of_string(string),
            Value::File(_) => SIZE_OF_FILE,
        }
}

/// To release a string can run the finalizer of an addon, so none is while `entries` is borrowed.
#[derive(Default)]
pub(crate) struct DOMFormData {
    entries: RefCell<BabyVec<Entry>>,
    reported_size: ReportedSize,
}

impl DOMFormData {
    pub(crate) fn entry_list(&self) -> Ref<'_, [Entry]> {
        Ref::map(self.entries.borrow(), BabyVec::as_slice)
    }

    #[inline]
    pub(crate) fn push(&self, entry: Entry) -> core::result::Result<(), AllocError> {
        let result = webidl::try_push(&mut self.entries.borrow_mut(), entry);
        result.map_err(|_| AllocError)
    }

    pub(crate) fn finish_parsing(mut self, global: &JSGlobalObject) -> JSValue {
        JsScope::of(global, |cx| {
            let mut content = 0;
            for entry in self.entries.get_mut().iter() {
                content += size_of_content(entry, ReportedSize::claim);
            }
            self.reported_size = ReportedSize::new(self.size_of_list(), content);
            self.into_js(&cx.heap).to_js()
        })
    }

    #[inline]
    fn push_passed<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        entry: Entry,
    ) -> Result<'a, ()> {
        let is_file = matches!(entry.1, Value::File(_));
        self.push(entry)?;
        let content = self.reported_size.content() + if is_file { SIZE_OF_FILE } else { 0 };
        self.reported_size.set(self.size_of_list(), content);
        self.reported_size.report_growth(heap, this.as_value());
        Ok(())
    }

    #[inline]
    fn did_remove(&self, replaced: Option<&Entry>, (first, others): &Removed<Entry>) {
        let entries = replaced.into_iter().chain(first).chain(others);
        let sizes = entries.map(|entry| size_of_content(entry, |it| it.byte_length()));
        self.reported_size.remove_content(sizes.sum());
    }

    fn size_of_list(&self) -> usize {
        self.entries.borrow().capacity() * size_of::<Entry>()
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.reported_size.get()
    }

    fn entry_at<R>(&self, index: usize, f: impl FnOnce(&Entry) -> R) -> Option<R> {
        self.entries.borrow().get(index).map(f)
    }

    fn name_and_value_at<'a>(&self, heap: &JsHeap<'a>, index: usize) -> Option<[JsLocal<'a>; 2]> {
        let prepare = |it: &Entry| (heap.prepare_string_with_cache(&it.0), it.1.prepare(heap));
        let (name, value) = self.entry_at(index, prepare)?;
        Some([name.finish(heap).as_value(), value.finish(heap)])
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let entries = self.entries.borrow();
        let costs = entries.iter().map(|(name, value)| {
            name.byte_length()
                + match value {
                    Value::String(string) => string.byte_length(),
                    Value::File(file) => SIZE_OF_FILE + file.blob.estimated_size(),
                }
        });
        size_of_val(&entries[..]) + costs.sum::<usize>()
    }

    pub(crate) fn constructor() -> Self {
        Self::default()
    }

    pub(crate) fn append<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        name: WTFString,
        value: JsLocal<'a>,
        filename: Option<JsLocal<'a>>,
    ) -> Result<'a, ()> {
        let value = Value::convert(cx, value, filename)?;
        self.push_passed(this, &cx.heap, (name, value))
    }

    pub(crate) fn set<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        name: WTFString,
        value: JsLocal<'a>,
        filename: Option<JsLocal<'a>>,
    ) -> Result<'a, ()> {
        let value = Value::convert(cx, value, filename)?;
        let mut entries = self.entries.borrow_mut();
        let first = (entries.iter()).position(|it| it.0.eq_code_units(&name));
        let Some(first) = first else {
            drop(entries);
            return self.push_passed(this, &cx.heap, (name, value));
        };
        let old = core::mem::replace(&mut entries[first], (name, value));
        let is_removed = |it: &Entry| it.0.eq_code_units(&old.0);
        let removed = webidl::remove_all(&mut entries, first + 1, is_removed);
        drop(entries);
        self.did_remove(Some(&old), &removed);
        Ok(cx.heap.release((old, removed))?)
    }

    pub(crate) fn delete<'a>(&self, heap: &JsHeap<'a>, name: Text<'a>) -> JsResult<()> {
        let name = name.resolve(heap)?;
        let is_removed = |it: &Entry| it.0.eq_code_units(&name);
        let removed = webidl::remove_all(&mut self.entries.borrow_mut(), 0, is_removed);
        self.did_remove(None, &removed);
        heap.release(removed)
    }

    pub(crate) fn get<'a>(&self, heap: &JsHeap<'a>, name: Text<'a>) -> JsResult<JsLocal<'a>> {
        let value = {
            let name = name.resolve(heap)?;
            (self.entries.borrow().iter())
                .find(|it| it.0.eq_code_units(&name))
                .map(|it| it.1.prepare(heap))
        };
        Ok(value.map_or(JsLocal::NULL, |it| it.finish(heap)))
    }

    pub(crate) fn get_all<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: Text<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let (name, mut values) = (name.resolve(heap)?, SmallVec::<[_; 8]>::new());
        values.extend(
            (self.entries.borrow().iter())
                .filter(|it| it.0.eq_code_units(&name))
                .map(|it| it.1.clone()),
        );
        heap.create_array(values.drain(..), |heap, it| Ok(it.into_js(heap)))
    }

    pub(crate) fn has<'a>(&self, heap: &JsHeap<'a>, name: Text<'a>) -> JsResult<bool> {
        let name = name.resolve(heap)?;
        Ok((self.entries.borrow().iter()).any(|it| it.0.eq_code_units(&name)))
    }

    pub(crate) fn entries<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, FormDataIterator> {
        FormDataIterator::create(this, heap, IterationKind::Entries)
    }

    pub(crate) fn keys<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, FormDataIterator> {
        FormDataIterator::create(this, heap, IterationKind::Keys)
    }

    pub(crate) fn values<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, FormDataIterator> {
        FormDataIterator::create(this, heap, IterationKind::Values)
    }

    pub(crate) fn for_each<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        callback: JsLocal<'a>,
        this_arg: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let mut indices = 0..;
        webidl::for_each(cx, this.as_value(), callback, this_arg, |heap| {
            Ok((indices.next()).and_then(|index| self.name_and_value_at(heap, index)))
        })
    }

    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSObject>> {
        if self.get_length() == 0 {
            return Ok(heap.create_empty_object());
        }
        let to_identifier = |it: &WTFString| bun_jsc::js_object::Identifier::from_wtf(heap, it);
        webidl::group_by_name(heap, "FormData", self.entry_list(), to_identifier, |it| {
            it.into_js(heap)
        })
    }

    pub(crate) fn get_length(&self) -> u32 {
        self.entries.borrow().len() as u32
    }
}

pub(crate) struct FormDataIterator {
    kind: IterationKind,
    index: Cell<usize>,
}

impl FormDataIterator {
    fn create<'a>(
        target: JsWrapper<'a, DOMFormData>,
        heap: &JsHeap<'a>,
        kind: IterationKind,
    ) -> JsWrapper<'a, Self> {
        let index = Cell::new(0);
        let this = Self { kind, index }.into_js(target.realm(heap));
        js_FormDataIterator::set_target(this, heap, target);
        this
    }

    pub(crate) fn next<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let Some(target) = js_FormDataIterator::target(this, heap) else {
            return Ok(heap.create_iterator_result(None));
        };
        let (form, index) = (target.payload_guard(), self.index.get());
        self.index.set(index + 1);
        let value = match self.kind {
            IterationKind::Keys => (form
                .entry_at(index, |it| heap.prepare_string_with_cache(&it.0)))
            .map(|it| it.finish(heap).as_value()),
            IterationKind::Values => {
                (form.entry_at(index, |it| it.1.prepare(heap))).map(|it| it.finish(heap))
            }
            IterationKind::Entries => (form.name_and_value_at(heap, index))
                .map(|pair| this.realm(heap).create_pair(pair))
                .transpose()?,
        };
        if value.is_none() {
            js_FormDataIterator::clear_target(this);
        }
        Ok(heap.create_iterator_result(value))
    }
}
