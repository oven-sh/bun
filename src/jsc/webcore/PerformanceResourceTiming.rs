//! https://github.com/nodejs/node/blob/v26.12.1/lib/internal/perf/resource_timing.js

use std::rc::Rc;

use super::performance_entry::{Name, PerformanceEntry, clone_value};
use super::structured_clone::Message;
use crate::bindgen::{IntoError as _, JsLocal, JsScope, JsWrapper, Result};
use crate::{ErrorCode, JSObject};

/// `performance.markResourceTiming()` does not validate what it is given, and an attribute is that.
#[derive(Default)]
enum Value {
    #[default]
    Undefined,
    Number(f64),
    Text(bun_core::String),
    Other(Box<Message>),
}

impl Value {
    fn text(text: &'static str) -> Self {
        Self::Text(bun_core::String::static_(text))
    }

    fn new<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        Ok(if value.is_undefined() {
            Self::Undefined
        } else if let Some(number) = value.to_js().get_number() {
            Self::Number(number)
        } else if value.as_string().is_some() {
            Self::Text(value.to_js().to_bun_string(cx.global())?)
        } else {
            Self::Other(clone_value(cx, value)?)
        })
    }

    fn number(&self) -> f64 {
        match *self {
            Self::Number(number) => number,
            _ => f64::NAN,
        }
    }

    fn to_js<'a>(&self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
        Ok(match self {
            Self::Undefined => JsLocal::UNDEFINED,
            Self::Number(number) => JsLocal::number(*number),
            Self::Text(text) => cx.heap.create_string(text.clone())?.as_value(),
            Self::Other(value) => (value.read(cx)).map_err(|it| it.into_error(&cx.heap))?,
        })
    }
}

pub struct PerformanceResourceTiming;

type Object<'a> = JsWrapper<'a, PerformanceResourceTiming>;

macro_rules! attributes {
    ($($attribute:ident $name:literal $getter:ident,)*) => {
        /// In the order of `toJSON()`.
        #[derive(Clone, Copy)]
        enum Attribute {
            $($attribute,)*
        }

        const ATTRIBUTES: &[(Attribute, &str)] = &[$((Attribute::$attribute, $name),)*];

        impl PerformanceResourceTiming {
            $(pub(crate) fn $getter<'a>(
                &self,
                this: Object<'a>,
                cx: &mut JsScope<'a>,
            ) -> Result<'a, JsLocal<'a>> {
                Self::attribute(this, cx, Attribute::$attribute)
            })*
        }
    };
}

attributes! {
    InitiatorType "initiatorType" get_initiator_type,
    NextHopProtocol "nextHopProtocol" get_next_hop_protocol,
    WorkerStart "workerStart" get_worker_start,
    RedirectStart "redirectStart" get_redirect_start,
    RedirectEnd "redirectEnd" get_redirect_end,
    FetchStart "fetchStart" get_fetch_start,
    DomainLookupStart "domainLookupStart" get_domain_lookup_start,
    DomainLookupEnd "domainLookupEnd" get_domain_lookup_end,
    ConnectStart "connectStart" get_connect_start,
    ConnectEnd "connectEnd" get_connect_end,
    SecureConnectionStart "secureConnectionStart" get_secure_connection_start,
    RequestStart "requestStart" get_request_start,
    FinalResponseHeadersStart "finalResponseHeadersStart" get_final_response_headers_start,
    FirstInterimResponseStart "firstInterimResponseStart" get_first_interim_response_start,
    ResponseStart "responseStart" get_response_start,
    ResponseEnd "responseEnd" get_response_end,
    TransferSize "transferSize" get_transfer_size,
    EncodedBodySize "encodedBodySize" get_encoded_body_size,
    DecodedBodySize "decodedBodySize" get_decoded_body_size,
    DeliveryType "deliveryType" get_delivery_type,
    ResponseStatus "responseStatus" get_response_status,
    RenderBlockingStatus "renderBlockingStatus" get_render_blocking_status,
    ContentType "contentType" get_content_type,
    ContentEncoding "contentEncoding" get_content_encoding,
}

#[derive(Clone, Copy, Default)]
struct Delivery {
    is_cached: bool,
    is_blocking: bool,
}

#[derive(Default)]
pub(super) struct Attributes([Value; ATTRIBUTES.len()]);

impl Attributes {
    fn set(&mut self, attribute: Attribute, value: Value) {
        self.0[attribute as usize] = value;
    }

    fn get(&self, attribute: Attribute) -> &Value {
        use Attribute::{FinalResponseHeadersStart, FirstInterimResponseStart, ResponseStart};
        &self.0[match attribute {
            ResponseStart if self.get(FirstInterimResponseStart).number() > 0.0 => {
                FirstInterimResponseStart
            }
            ResponseStart => FinalResponseHeadersStart,
            _ => attribute,
        } as usize]
    }

    /// With what follows from the others, and the defaults.
    fn into_entry(
        mut self: Box<Self>,
        url: Name<'_>,
        start: f64,
        delivery: Delivery,
    ) -> Rc<PerformanceEntry> {
        use Attribute as A;
        for it in [A::ContentType, A::ContentEncoding, A::DeliveryType] {
            if matches!(self.get(it), Value::Undefined) {
                self.set(it, Value::text(""));
            }
        }
        if matches!(self.get(A::FirstInterimResponseStart), Value::Undefined) {
            self.set(A::FirstInterimResponseStart, Value::Number(0.0));
        }
        let transferred = self.get(A::EncodedBodySize).number() + 300.0;
        let transferred = if delivery.is_cached { 0.0 } else { transferred };
        self.set(A::TransferSize, Value::Number(transferred));
        let status = if delivery.is_blocking {
            "blocking"
        } else {
            "non-blocking"
        };
        self.set(A::RenderBlockingStatus, Value::text(status));
        let end = self.get(A::ResponseEnd).number();
        PerformanceEntry::new_resource(url, start, end, self)
    }
}

/// What `fetch()` has measured. The times are those of `performance.now()`.
#[derive(Default)]
pub struct FetchTimes {
    pub start: f64,
    pub response_start: f64,
    pub response_end: f64,
    pub encoded_body_size: f64,
    pub decoded_body_size: f64,
    pub status: u32,
}

impl FetchTimes {
    pub(super) fn to_entry(&self, url: Name<'_>) -> Rc<PerformanceEntry> {
        use Attribute as A;
        let mut attributes = Box::<Attributes>::default();
        attributes.set(A::InitiatorType, Value::text("fetch"));
        for (attribute, number) in [
            (A::WorkerStart, 0.0),
            (A::RedirectStart, 0.0),
            (A::RedirectEnd, 0.0),
            (A::FetchStart, self.start),
            (A::DomainLookupStart, self.start),
            (A::DomainLookupEnd, self.start),
            (A::ConnectStart, self.start),
            (A::ConnectEnd, self.start),
            (A::SecureConnectionStart, self.start),
            (A::RequestStart, self.start),
            (A::FinalResponseHeadersStart, self.response_start),
            (A::ResponseEnd, self.response_end),
            (A::EncodedBodySize, self.encoded_body_size),
            (A::DecodedBodySize, self.decoded_body_size),
            (A::ResponseStatus, f64::from(self.status)),
        ] {
            attributes.set(attribute, Value::Number(number));
        }
        attributes.into_entry(url, self.start, Delivery::default())
    }
}

/// The arguments of `performance.markResourceTiming()`.
pub(super) struct MarkResourceTimingArgs<'a> {
    pub timing: JsLocal<'a>,
    pub url: Name<'a>,
    pub initiator_type: JsLocal<'a>,
    pub cache_mode: JsLocal<'a>,
    pub body: JsLocal<'a>,
    pub status: JsLocal<'a>,
    pub delivery_type: JsLocal<'a>,
}

fn member<'a>(
    cx: &mut JsScope<'a>,
    holder: JsLocal<'a>,
    name: &'static str,
) -> Result<'a, JsLocal<'a>> {
    match holder.downcast::<JSObject>() {
        Some(holder) => Ok(holder.get_named(cx, name)?),
        None => Ok(JsLocal::UNDEFINED),
    }
}

impl<'a> MarkResourceTimingArgs<'a> {
    pub(super) fn to_entry(&self, cx: &mut JsScope<'a>) -> Result<'a, Rc<PerformanceEntry>> {
        use Attribute as A;
        let cache_mode = self.cache_mode.as_string();
        let cache_mode = cache_mode.map(|it| it.to_js().to_bun_string(cx.global()));
        let is_cached = match cache_mode.transpose()? {
            Some(mode) if mode.is_empty() => false,
            Some(mode) if mode.eq_ascii(b"local") => true,
            _ => {
                let message = format_args!("cache must be an empty string or 'local'");
                return Err(cx
                    .heap
                    .error_with_code(ErrorCode::INTERNAL_ASSERTION, message));
            }
        };
        let (timing, body) = (self.timing, self.body);
        let connection = member(cx, timing, "finalConnectionTimingInfo")?;
        let start = member(cx, timing, "startTime")?;
        let start = Value::new(cx, start)?.number();
        let mut attributes = Box::<Attributes>::default();
        for (attribute, holder, name) in [
            (A::ResponseEnd, timing, "endTime"),
            (A::WorkerStart, timing, "finalServiceWorkerStartTime"),
            (A::RedirectStart, timing, "redirectStartTime"),
            (A::RedirectEnd, timing, "redirectEndTime"),
            (A::FetchStart, timing, "postRedirectStartTime"),
            (A::RequestStart, timing, "finalNetworkRequestStartTime"),
            (
                A::FinalResponseHeadersStart,
                timing,
                "finalNetworkResponseStartTime",
            ),
            (
                A::FirstInterimResponseStart,
                timing,
                "firstInterimNetworkResponseStartTime",
            ),
            (A::EncodedBodySize, timing, "encodedBodySize"),
            (A::DecodedBodySize, timing, "decodedBodySize"),
            (A::DomainLookupStart, connection, "domainLookupStartTime"),
            (A::DomainLookupEnd, connection, "domainLookupEndTime"),
            (A::ConnectStart, connection, "connectionStartTime"),
            (A::ConnectEnd, connection, "connectionEndTime"),
            (
                A::SecureConnectionStart,
                connection,
                "secureConnectionStartTime",
            ),
            (A::NextHopProtocol, connection, "ALPNNegotiatedProtocol"),
            (A::ContentType, body, "contentType"),
            (A::ContentEncoding, body, "contentEncoding"),
        ] {
            let value = member(cx, holder, name)?;
            attributes.set(attribute, Value::new(cx, value)?);
        }
        let is_blocking = member(cx, timing, "renderBlocking")?.to_js() == crate::JSValue::TRUE;
        attributes.set(A::InitiatorType, Value::new(cx, self.initiator_type)?);
        attributes.set(A::ResponseStatus, Value::new(cx, self.status)?);
        attributes.set(A::DeliveryType, Value::new(cx, self.delivery_type)?);
        let delivery = Delivery {
            is_cached,
            is_blocking,
        };
        Ok(attributes.into_entry(self.url, start, delivery))
    }
}

impl PerformanceResourceTiming {
    #[inline(never)]
    fn attribute<'a>(
        this: Object<'a>,
        cx: &mut JsScope<'a>,
        attribute: Attribute,
    ) -> Result<'a, JsLocal<'a>> {
        match this.base().payload_guard().attributes() {
            Some(attributes) => attributes.get(attribute).to_js(cx),
            None => Ok(JsLocal::UNDEFINED),
        }
    }

    pub(crate) fn to_json<'a>(
        &self,
        this: Object<'a>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let json = (this.base().payload_guard()).to_json(this.base(), &cx.heap)?;
        for &(attribute, name) in ATTRIBUTES {
            let value = Self::attribute(this, cx, attribute)?;
            (json.to_js()).put(cx.global(), name.as_bytes(), value.to_js());
        }
        Ok(json)
    }
}
