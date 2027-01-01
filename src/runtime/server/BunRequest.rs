//! The `Request` of a route of `Bun.serve()`.
#![forbid(unsafe_code)]

use bun_core::{EncodedSlice, WTFStringImplExt as _};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, Result};
use bun_jsc::js_threads;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::webcore::{GlobalScope, Headers};
use bun_jsc::{
    BuiltinName, HTTPHeaderName, JSGlobalObject, JSObject, JSValue, MarkedValues, WrapperGuard,
};
use bun_ptr::RefPtr;

use crate::generated_bindgen::bun_request::js_BunRequest as js;
use crate::webcore::body::BodyMixin as _;
use crate::webcore::{CookieMap, Request};

type Object<'a> = JsWrapper<'a, js::Instance>;

fn create_empty_params<'a>(heap: &JsHeap<'a>) -> JsLocal<'a, JSObject> {
    let prototype = GlobalScope::request_params_prototype(heap);
    (heap.create_object_with_prototype(prototype).as_seen()).upcast()
}

fn copy_params<'a>(
    cx: &mut JsScope<'a>,
    params: JsLocal<'a, JSObject>,
) -> Result<'a, JsLocal<'a, JSObject>> {
    let names = params.keys(cx)?;
    MarkedValues::scope(|values| {
        for name in names.names() {
            values.try_push(params.get_by_impl(cx, name)?)?;
        }
        let prototype = GlobalScope::request_params_prototype(&cx.heap);
        let copy = cx.heap.create_object_with_prototype(prototype);
        let values = (0..).map_while(|index| values.get(index));
        for (name, value) in names.identifiers().iter().zip(values) {
            copy.upcast().put_by_identifier(&cx.heap, name, value)?;
        }
        Ok(copy.as_seen().upcast())
    })
}

pub(crate) fn params_of(global: &JSGlobalObject, value: JSValue) -> Option<JSValue> {
    let heap = JsHeap::from_global(global);
    let request = js::downcast(JsLocal::new(heap, value), heap)?;
    Some(js::params(request, heap).map_or(JSValue::UNDEFINED, JsLocal::to_js))
}

impl Request {
    fn into_bun_request<'a>(self: RefPtr<Self>, heap: &JsHeap<'a>) -> Object<'a> {
        self.calculate_estimated_byte_size();
        let object = js::create(heap, self);
        if js_threads::enabled() {
            let this = js::guard(object);
            this.set_js_ref_weak();
            this.prepare_for_threads(object.to_js(), VirtualMachine::get().global());
        }
        object
    }

    pub(super) fn wrap_for_route<'a>(
        self: RefPtr<Self>,
        heap: &JsHeap<'a>,
        params: JsLocal<'a, JSObject>,
    ) -> WrapperGuard<'a, Self> {
        let object = self.into_bun_request(heap);
        js::set_params(object, heap, params);
        js::guard(object)
    }

    /// A page gets its parameters as a prop.
    pub(super) fn wrap_for_bake(
        self: RefPtr<Self>,
        global: &JSGlobalObject,
    ) -> WrapperGuard<'_, Self> {
        let heap = JsHeap::from_global(global);
        self.wrap_for_route(heap, create_empty_params(heap))
    }

    pub(crate) fn get_params<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> JsLocal<'a, JSObject> {
        js::params(this, heap).unwrap_or_else(|| {
            let params = create_empty_params(heap);
            js::set_params(this, heap, params);
            params
        })
    }

    pub(crate) fn get_cookies<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        if let Some(cookies) = js::cookies(this, &cx.heap) {
            return Ok(cookies.as_value().as_value());
        }
        let headers = this.as_value().get(cx, BuiltinName::headers)?;
        let Some(headers) = headers.as_class_ref::<Headers>() else {
            return Ok(JsLocal::UNDEFINED);
        };
        let header = headers.list().fast_get_string(HTTPHeaderName::Cookie);
        drop(headers);
        let header = (header.as_ref()).map_or(EncodedSlice::EMPTY, |it| it.to_encoded_slice());
        let cookies = CookieMap::from_header(header)?.into_js(&cx.heap);
        let shared = cookies.payload_guard().share();
        let _locker = self.head_lock.lock();
        if js_threads::enabled()
            && let Some(earlier) = js::cookies(this, &cx.heap)
        {
            return Ok(earlier.as_value().as_value());
        }
        // First, so that what another thread sets is sent.
        self.request_context.get().set_cookies(shared);
        js::set_cookies(this, &cx.heap, cookies);
        Ok(cookies.as_value().as_value())
    }

    pub(crate) fn clone_with_params<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.throw_if_body_unusable(cx.global())?;
        let clone = RefPtr::new(self.clone(&cx.js_thread())?).into_bun_request(&cx.heap);
        let request = js::guard(clone);
        request.set_js_ref_weak();
        request.check_body_stream_ref(cx.global());
        self.sync_cloned_body_stream_caches(this.to_js(), clone.to_js(), cx.global());

        if let Some(params) = js::params(this, &cx.heap) {
            let params = copy_params(cx, params)?;
            js::set_params(clone, &cx.heap, params);
        }
        if let Some(cookies) = js::cookies(this, &cx.heap) {
            let cookies = cookies.payload_guard().duplicate().into_js(&cx.heap);
            js::set_cookies(clone, &cx.heap, cookies);
        }
        Ok(clone.as_value().as_value())
    }
}
