/// What the layer that frames a response has to know. RFC 9113 §8.2.2 and RFC 9114 §4.2 forbid the last three.
#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum ResponseField {
    Other,
    Date,
    ContentLength,
    Connection,
    TransferEncoding,
    HopByHop,
}

// `uWS::ResponseField`
bun_core::assert_ffi_discr!(
    ResponseField, u8;
    Other = 0, Date = 1, ContentLength = 2, Connection = 3, TransferEncoding = 4, HopByHop = 5,
);

impl ResponseField {
    #[inline]
    pub fn new(name: &[u8], value: &[u8]) -> Self {
        let is = |lowercase: &[u8]| name.eq_ignore_ascii_case(lowercase);
        match name.len() {
            2 if is(b"te") && !value.eq_ignore_ascii_case(b"trailers") => Self::HopByHop,
            4 if is(b"date") => Self::Date,
            7 if is(b"upgrade") => Self::HopByHop,
            10 if is(b"connection") => Self::Connection,
            10 if is(b"keep-alive") => Self::HopByHop,
            14 if is(b"content-length") => Self::ContentLength,
            16 if is(b"proxy-connection") => Self::HopByHop,
            17 if is(b"transfer-encoding") => Self::TransferEncoding,
            _ => Self::Other,
        }
    }
}
