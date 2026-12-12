use crate::UsIoVec;
use crate::h3::Request as H3Request;

/// Transport-agnostic request handle. Static/file routes (and RangeRequest)
/// take this so the same handler body serves HTTP/1.1 and HTTP/3 without
/// `anytype` — `inline else` keeps dispatch monomorphic.
#[derive(Clone, Copy)]
pub enum AnyRequest<'a> {
    H1(&'a Request),
    H3(&'a H3Request),
}

impl AnyRequest<'_> {
    pub fn header(&self, name: &[u8]) -> Option<&[u8]> {
        match self {
            Self::H1(r) => r.header(name),
            Self::H3(r) => r.header(name),
        }
    }
    pub fn method(&self) -> &[u8] {
        match self {
            Self::H1(r) => r.method(),
            Self::H3(r) => r.method(),
        }
    }
    pub fn url(&self) -> &[u8] {
        match self {
            Self::H1(r) => r.url(),
            Self::H3(r) => r.url(),
        }
    }
    pub fn parameter(&self, index: u16) -> &[u8] {
        match self {
            Self::H1(r) => r.parameter(index),
            Self::H3(r) => r.parameter(index),
        }
    }
    pub fn set_yield(&self, y: bool) {
        match self {
            Self::H1(r) => r.set_yield(y),
            Self::H3(r) => r.set_yield(y),
        }
    }
    /// The HTTP/1 parser's verdict, not a header lookup. HTTP/2 and HTTP/3 have no transfer codings (RFC 9114 4.2).
    pub fn has_transfer_encoding(&self) -> bool {
        match self {
            Self::H1(r) => r.has_transfer_encoding(),
            Self::H3(_) => false,
        }
    }
    /// The number uWS parsed and frames the body by.
    pub fn content_length(&self) -> Option<u64> {
        match self {
            Self::H1(r) => r.content_length(),
            Self::H3(r) => r.content_length(),
        }
    }
}

impl<'a> From<&'a Request> for AnyRequest<'a> {
    fn from(req: &'a Request) -> Self {
        Self::H1(req)
    }
}

impl<'a> From<&'a H3Request> for AnyRequest<'a> {
    fn from(req: &'a H3Request) -> Self {
        Self::H3(req)
    }
}

bun_opaque::opaque_handle! {
    /// uWS::Request C++ -> Rust bindings.
    pub struct Request;
}

impl Request {
    pub fn get_yield(&self) -> bool {
        c::uws_req_get_yield(self)
    }
    pub fn set_yield(&self, yield_: bool) {
        c::uws_req_set_yield(self, yield_)
    }
    pub fn parsed(&self) -> &bun_http1::request::Request<'_> {
        // SAFETY: http1.rs lent it to the handler that has `self` on its stack.
        unsafe { &*c::uws_req_get_parsed(self).cast() }
    }
    pub fn url(&self) -> &[u8] {
        self.parsed().target()
    }
    pub fn method(&self) -> &[u8] {
        self.parsed().lowercase_method()
    }
    pub fn header(&self, name: &[u8]) -> Option<&[u8]> {
        debug_assert!(name[0].is_ascii_lowercase());
        self.parsed().field(name).filter(|value| !value.is_empty())
    }
    /// The parser's verdict on the Transfer-Encoding header, the one that
    /// selects chunked body framing. `header(b"transfer-encoding")` sees only
    /// the first field and reports an empty value as `None`, so it disagrees
    /// with the framing for "Transfer-Encoding:" followed by
    /// "Transfer-Encoding: chunked".
    pub fn has_transfer_encoding(&self) -> bool {
        self.parsed().has_transfer_encoding()
    }
    pub fn content_length(&self) -> Option<u64> {
        self.parsed().content_length()
    }
    pub fn parameter(&self, index: u16) -> &[u8] {
        let mut value = UsIoVec::new(b"");
        c::uws_req_get_parameter(self, index, &mut value);
        value.as_slice()
    }
}

mod c {
    use super::{Request, UsIoVec};
    use core::ffi::{c_ushort, c_void};

    unsafe extern "C" {
        pub(super) safe fn uws_req_get_yield(res: &Request) -> bool;
        pub(super) safe fn uws_req_set_yield(res: &Request, yield_: bool);
        pub(super) safe fn uws_req_get_parsed(res: &Request) -> *const c_void;
        pub(super) safe fn uws_req_get_parameter<'a>(
            res: &'a Request,
            index: c_ushort,
            dest: &mut UsIoVec<'a>,
        );
    }
}
