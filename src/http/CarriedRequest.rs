//! A request that its caller carries, on its own thread and transport. Headers, redirects and decoding stay the client's.

use bun_http_types::ETag::Header;

use crate::internal_state::ResponseStage;
use crate::{
    Carrier, Error, HTTPRequestBody, HTTPVerboseLevel, InFlightRequest, Progress, Protocol,
    ReadyRequest, RequestBuffer, Response, StreamProgress, print_request,
};

/// The owner gets its results inside these calls.
#[must_use]
pub struct CarriedRequest(InFlightRequest);

/// What to send.
pub struct CarriedHop<'a> {
    pub method: &'a [u8],
    pub origin: Vec<u8>,
    pub path: &'a [u8],
    /// As for HTTP/1.1.
    pub headers: &'a [Header<'a>],
    /// `None`: the caller has the stream or the file.
    pub body: Option<&'a [u8]>,
    pub closes_connection: bool,
}

pub enum Carried {
    /// The response goes on, or what has arrived of it is still being decoded.
    Open(CarriedRequest),
    /// Let go of this hop and send the next one.
    Redirected(CarriedRequest),
    /// The owner has the last result.
    Finished,
    /// The owner has the failure.
    Failed,
}

impl CarriedRequest {
    pub fn new(ReadyRequest(mut http): ReadyRequest) -> Self {
        let body = core::mem::replace(&mut http.request_body, HTTPRequestBody::Bytes(b""));
        http.client.carrier = Carrier::Caller;
        http.client.begin_attempt(body);
        Self(InFlightRequest::new(http.into()))
    }

    pub fn with_hop<T>(&mut self, send: impl FnOnce(&CarriedHop<'_>) -> T) -> crate::Result<T> {
        let client = &mut *self.0;
        client.check_url_bytes()?;
        client.compress_body_for_send(false)?;
        let mut buffer = RequestBuffer::default();
        let (request, client) = client.build_request(&mut buffer);
        let (url, bytes) = (client.url.get(), client.state.request_body.slice());
        if client.verbose != HTTPVerboseLevel::None {
            let curl = client.verbose == HTTPVerboseLevel::Curl;
            print_request(Protocol::Http1_1, &request, url.href, false, bytes, curl);
        }
        let body = &client.state.original_request_body;
        Ok(send(&CarriedHop {
            method: request.method,
            origin: client.origin(),
            path: request.path,
            headers: request.headers,
            body: matches!(body, HTTPRequestBody::Bytes(_)).then_some(bytes),
            closes_connection: client.flags.disable_keepalive,
        }))
    }

    /// Takes what has arrived since the last call, if anything, and decodes as much as the consumer has room for.
    pub fn receive(mut self, head: Option<Response>, body: &[u8], ended: bool) -> Carried {
        let has_head = self.0.state.response_stage == ResponseStage::Body;
        if has_head == head.is_some() && (has_head || !body.is_empty() || ended) {
            return self.fail(Error::MalformedHTTPResponse);
        }
        if head.is_some() {
            // The head can make the rest moot.
            match self.advance(head, b"", false) {
                Carried::Open(open) => self = open,
                other => return other,
            }
        }
        self.advance(None, body, ended)
    }

    fn advance(mut self, head: Option<Response>, body: &[u8], ended: bool) -> Carried {
        if head.is_some() || !body.is_empty() || ended {
            match self.0.receive_from_stream(head, body, ended) {
                Ok(StreamProgress::Open) => {}
                Ok(StreamProgress::Complete) if !self.0.has_more() => return self.finish(),
                Ok(StreamProgress::Complete) => self.0.report_held_body(),
                Ok(StreamProgress::Redirect) => {
                    let result = self.0.begin_redirect();
                    self.0.release_prev_url();
                    return match result {
                        Ok(()) => Carried::Redirected(self),
                        Err(err) => self.fail(err),
                    };
                }
                Err(err) => return self.fail(err),
            }
        }
        match self.0.send_held_body() {
            Ok(Progress::Waiting) => Carried::Open(self),
            Ok(Progress::Ended) => self.finish(),
            Err(err) => self.fail(err),
        }
    }

    /// The consumer or the decoder is behind.
    pub fn holds_off_receiving(&self) -> bool {
        self.0.holds_off_receiving()
    }

    pub fn fail(mut self, err: Error) -> Carried {
        self.0.record_failure(err);
        self.finish();
        Carried::Failed
    }

    fn finish(self) -> Carried {
        InFlightRequest::hand_over(self.0.into_inner().into_box());
        Carried::Finished
    }
}
