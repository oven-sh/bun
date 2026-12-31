//! For a request whose owner decides which addresses it may dial, such as the `connect.lookup` of an undici `Agent`.

use bun_uws::udp::sockaddr_storage;

use crate::internal_state::WaitingFor;
use crate::request_trace::Event;
use crate::{Carrier, InFlightRequest};

/// The host that the request has to dial. It waits for [`crate::HTTPThread::schedule_lookup_answer`].
pub struct LookupRequest {
    /// Without the brackets of an IPv6 address.
    pub hostname: Box<[u8]>,
    pub port: u16,
    pub is_proxy: bool,
}

/// What a [`LookupRequest`] allows.
pub struct Resolved {
    addresses: Box<[sockaddr_storage]>,
    local: Option<sockaddr_storage>,
}

impl Resolved {
    /// `None` without an address. Only a connect to one address binds to `local`.
    pub fn new(
        addresses: Box<[sockaddr_storage]>,
        local: Option<&sockaddr_storage>,
    ) -> Option<Self> {
        match (addresses.len(), local.copied()) {
            (0, _) | (2.., Some(_)) => None,
            (_, local) => Some(Self { addresses, local }),
        }
    }

    pub(crate) fn target(&self, port: u16) -> bun_uws::ConnectTarget<'_> {
        bun_uws::ConnectTarget::Addresses {
            addresses: &self.addresses,
            port: port.into(),
            local: self.local.as_ref(),
        }
    }
}

impl InFlightRequest {
    /// Gives up its slot meanwhile: the owner may need one to find the answer (DNS over HTTPS).
    pub(crate) fn wait_for_lookup(mut self, port: u16) {
        self.trace(|_| Event::Connecting);
        self.carrier = Carrier::None;
        self.state.flags.waiting_for = Some(WaitingFor::Lookup);
        self.state.lookup_request = Some(Box::new(LookupRequest {
            hostname: crate::strip_ipv6_brackets(self.connected_url().hostname).into(),
            port,
            is_proxy: self.http_proxy().is_some(),
        }));
        self.send_partial_result();
        self.hold();
    }

    /// `None` unless the request is still in [`Self::wait_for_lookup`].
    pub(crate) fn take_waiting_for_lookup(async_http_id: u64) -> Option<Self> {
        let held = crate::http_thread().held.get(&async_http_id)?;
        (held.state.flags.waiting_for == Some(WaitingFor::Lookup))
            .then(|| Self::take_held(async_http_id))
    }

    pub(crate) fn resume_after_lookup(mut self, resolved: Box<Resolved>) {
        self.state.flags.waiting_for = None;
        self.state.resolved = Some(resolved);
        self.hold_slot(true);
        self.connect();
    }
}
