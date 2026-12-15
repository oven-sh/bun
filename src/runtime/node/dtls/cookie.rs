//! The stateless cookie exchange of RFC 6347, section 4.2.1, which BoringSSL leaves to its caller.

use core::net::{IpAddr, SocketAddr};

use bun_sha_hmac::{Algorithm, hmac};

const RECORD_HEADER_LEN: usize = 13;
const HANDSHAKE_HEADER_LEN: usize = 12;
const CONTENT_TYPE_HANDSHAKE: u8 = 22;
const CLIENT_HELLO: u8 = 1;
const HELLO_VERIFY_REQUEST: u8 = 3;
const DTLS_1_0: [u8; 2] = [0xfe, 0xff];
const VERSION_AND_RANDOM_LEN: usize = 2 + 32;
const MAX_SESSION_ID_LEN: usize = 32;
const COOKIE_LEN: usize = 32;
const REPLY_BODY_LEN: usize = 2 + 1 + COOKIE_LEN;
const REPLY_LEN: usize = RECORD_HEADER_LEN + HANDSHAKE_HEADER_LEN + REPLY_BODY_LEN;
/// A cookie is good in the window it was made in and in the next.
const WINDOW_NS: u64 = 30_000_000_000;

// The reply to an address that is not verified is shorter than anything `ClientHello::parse` takes.
const _: () =
    assert!(REPLY_LEN < RECORD_HEADER_LEN + HANDSHAKE_HEADER_LEN + VERSION_AND_RANDOM_LEN + 2);

pub(super) fn could_be_client_hello(datagram: &[u8]) -> bool {
    let Some((header, [CLIENT_HELLO, rest @ ..])) =
        datagram.split_first_chunk::<RECORD_HEADER_LEN>()
    else {
        return false;
    };
    header[0] == CONTENT_TYPE_HANDSHAKE
        && header[1] == DTLS_1_0[0]
        && usize::from(u16::from_be_bytes([header[11], header[12]])) <= rest.len() + 1
}

pub(super) struct ClientHello<'a> {
    record_seq: [u8; 6],
    pub(super) message_seq: u16,
    /// What precedes the cookie. The client repeats it.
    parameters: &'a [u8],
    cookie: &'a [u8],
}

impl<'a> ClientHello<'a> {
    /// The first fragment, which has to reach past the cookie, of what passed [`could_be_client_hello`].
    pub(super) fn parse(datagram: &'a [u8]) -> Option<Self> {
        let (&[_, _, _, 0, 0, record_seq @ .., len1, len0], rest) =
            datagram.split_first_chunk::<RECORD_HEADER_LEN>()?
        else {
            return None;
        };
        let record = rest.get(..usize::from(u16::from_be_bytes([len1, len0])))?;
        let (&[_, m2, m1, m0, seq1, seq0, 0, 0, 0, f2, f1, f0], rest) =
            record.split_first_chunk::<HANDSHAKE_HEADER_LEN>()?
        else {
            return None;
        };
        let fragment_len = u32::from_be_bytes([0, f2, f1, f0]);
        if fragment_len > u32::from_be_bytes([0, m2, m1, m0]) {
            return None;
        }
        let fragment = rest.get(..fragment_len as usize)?;
        let session_id_len = usize::from(*fragment.get(VERSION_AND_RANDOM_LEN)?);
        if session_id_len > MAX_SESSION_ID_LEN {
            return None;
        }
        let (parameters, rest) =
            fragment.split_at_checked(VERSION_AND_RANDOM_LEN + 1 + session_id_len)?;
        let (&cookie_len, rest) = rest.split_first()?;
        Some(Self {
            record_seq,
            message_seq: u16::from_be_bytes([seq1, seq0]),
            parameters,
            cookie: rest.get(..usize::from(cookie_len))?,
        })
    }

    pub(super) fn record_seq(&self) -> u64 {
        let [a, b, c, d, e, f] = self.record_seq;
        u64::from_be_bytes([0, 0, a, b, c, d, e, f])
    }
}

pub(super) struct CookieSecret([u8; 32]);

impl CookieSecret {
    pub(super) fn random() -> Self {
        let mut secret = Self([0; 32]);
        bun_boringssl_sys::rand_bytes(&mut secret.0);
        secret
    }

    fn cookie(
        &self,
        peer: SocketAddr,
        window: u64,
        hello: &ClientHello<'_>,
    ) -> Option<[u8; COOKIE_LEN]> {
        const FIXED_LEN: usize = 8 + 16 + 4 + 2;
        let (ip, scope_id) = match peer {
            SocketAddr::V4(peer) => (peer.ip().to_ipv6_mapped(), 0),
            SocketAddr::V6(peer) => (*peer.ip(), peer.scope_id()),
        };
        let mut message = [0u8; FIXED_LEN + VERSION_AND_RANDOM_LEN + 1 + MAX_SESSION_ID_LEN];
        message[..8].copy_from_slice(&window.to_be_bytes());
        message[8..24].copy_from_slice(&ip.octets());
        message[24..28].copy_from_slice(&scope_id.to_be_bytes());
        message[28..FIXED_LEN].copy_from_slice(&peer.port().to_be_bytes());
        let len = FIXED_LEN + hello.parameters.len();
        message[FIXED_LEN..len].copy_from_slice(hello.parameters);
        let mut out = [0u8; hmac::EVP_MAX_MD_SIZE];
        hmac::generate(&self.0, &message[..len], Algorithm::Sha256, &mut out)?
            .first_chunk()
            .copied()
    }

    pub(super) fn verify(&self, peer: SocketAddr, now_ns: u64, hello: &ClientHello<'_>) -> bool {
        let window = now_ns / WINDOW_NS;
        hello.cookie.len() == COOKIE_LEN
            && [window, window.wrapping_sub(1)].into_iter().any(|window| {
                self.cookie(peer, window, hello).is_some_and(|expected| {
                    bun_boringssl_sys::constant_time_eq(&expected, hello.cookie)
                })
            })
    }

    pub(super) fn hello_verify_request(
        &self,
        peer: SocketAddr,
        now_ns: u64,
        hello: &ClientHello<'_>,
    ) -> Option<[u8; REPLY_LEN]> {
        const BODY_LEN: u8 = REPLY_BODY_LEN as u8;
        let [seq1, seq0] = hello.message_seq.to_be_bytes();
        let mut reply = [0u8; REPLY_LEN];
        reply[0] = CONTENT_TYPE_HANDSHAKE;
        reply[1..3].copy_from_slice(&DTLS_1_0);
        reply[5..11].copy_from_slice(&hello.record_seq);
        reply[12] = HANDSHAKE_HEADER_LEN as u8 + BODY_LEN;
        reply[13..25].copy_from_slice(&[
            HELLO_VERIFY_REQUEST,
            0,
            0,
            BODY_LEN,
            seq1,
            seq0,
            0,
            0,
            0,
            0,
            0,
            BODY_LEN,
        ]);
        reply[25..27].copy_from_slice(&DTLS_1_0);
        reply[27] = COOKIE_LEN as u8;
        reply[28..].copy_from_slice(&self.cookie(peer, now_ns / WINDOW_NS, hello)?);
        Some(reply)
    }
}

impl Drop for CookieSecret {
    fn drop(&mut self) {
        bun_alloc::secure_zero(&mut self.0);
    }
}

/// Orders the sessions of one host next to each other.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct PeerKey {
    ip: IpAddr,
    scope_id: u32,
    port: u16,
}

impl PeerKey {
    pub(super) fn port_range(self) -> core::ops::RangeInclusive<Self> {
        Self { port: 0, ..self }..=Self {
            port: u16::MAX,
            ..self
        }
    }
}

impl From<SocketAddr> for PeerKey {
    fn from(peer: SocketAddr) -> Self {
        Self {
            ip: peer.ip().to_canonical(),
            scope_id: match peer {
                SocketAddr::V4(_) => 0,
                SocketAddr::V6(peer) => peer.scope_id(),
            },
            port: peer.port(),
        }
    }
}
