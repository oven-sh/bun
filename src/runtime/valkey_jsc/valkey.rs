//! Where a client connects.

use bstr::BStr;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_sys::SystemErrno;
use bun_uws as uws;

use crate::dns_jsc::answer_jsc::code_without_prefix;

/// Valkey protocol types (standalone, TLS, Unix socket)
#[derive(Copy, Clone, Eq, PartialEq)]
pub(crate) enum Protocol {
    Standalone,
    StandaloneUnix,
    StandaloneTls,
    StandaloneTlsUnix,
}

bun_core::comptime_string_map! {
    pub(crate) static PROTOCOL_MAP: Protocol = {
        b"valkey" => Protocol::Standalone,
        b"valkeys" => Protocol::StandaloneTls,
        b"valkey+tls" => Protocol::StandaloneTls,
        b"valkey+unix" => Protocol::StandaloneUnix,
        b"valkey+tls+unix" => Protocol::StandaloneTlsUnix,
        b"redis" => Protocol::Standalone,
        b"rediss" => Protocol::StandaloneTls,
        b"redis+tls" => Protocol::StandaloneTls,
        b"redis+unix" => Protocol::StandaloneUnix,
        b"redis+tls+unix" => Protocol::StandaloneTlsUnix,
    };
}

impl Protocol {
    // `static` items are not allowed in `impl` blocks, so the map lives at
    // module level; this keeps the `Protocol::MAP` path for call sites.
    pub(crate) const MAP: &'static __ComptimeStringMap_PROTOCOL_MAP = &PROTOCOL_MAP;

    pub(crate) fn is_tls(self) -> bool {
        matches!(self, Protocol::StandaloneTls | Protocol::StandaloneTlsUnix)
    }
}

#[derive(Default, Clone)]
pub(crate) enum TLS {
    #[default]
    None,
    Enabled,
    Custom(Box<bun_http::ssl_config::Builder>),
}

impl TLS {
    pub(crate) fn reject_unauthorized(&self, vm: &VirtualMachine) -> bool {
        match self {
            TLS::Custom(given) => given.reject_unauthorized != Some(false),
            TLS::Enabled => vm.get_tls_reject_unauthorized(),
            _ => false,
        }
    }

    /// `tls.serverName`: replaces the URL host as SNI and as the name the certificate must match.
    pub(crate) fn server_name(&self) -> Option<&[u8]> {
        match self {
            TLS::Custom(given) => given.server_name_bytes().filter(|name| !name.is_empty()),
            _ => None,
        }
    }
}

/// Where the URL is from.
#[derive(Copy, Clone, Debug)]
pub(crate) enum Origin {
    Given,
    DefaultForUnset,
    DefaultForEmptyRedisUrl,
    DefaultForEmptyValkeyUrl,
}

impl Origin {
    pub(crate) fn url_from_env(env: &bun_dotenv::Loader) -> (&[u8], Origin) {
        let origin = match env.get(b"REDIS_URL") {
            Some(url @ [_, ..]) => return (url, Origin::Given),
            redis_url => match (redis_url, env.get(b"VALKEY_URL")) {
                (_, Some(url @ [_, ..])) => return (url, Origin::Given),
                (Some(_), _) => Origin::DefaultForEmptyRedisUrl,
                (None, Some(_)) => Origin::DefaultForEmptyValkeyUrl,
                (None, None) => Origin::DefaultForUnset,
            },
        };
        (b"valkey://localhost:6379", origin)
    }

    /// Behind the address in an error.
    fn note(self) -> &'static str {
        match self {
            Origin::Given => "",
            Origin::DefaultForUnset => " (REDIS_URL is not set)",
            Origin::DefaultForEmptyRedisUrl => " (REDIS_URL is empty)",
            Origin::DefaultForEmptyValkeyUrl => " (VALKEY_URL is empty)",
        }
    }
}

#[derive(Clone)]
pub(crate) enum Address {
    Unix(Box<[u8]>),
    Host {
        host: Box<[u8]>,
        port: u16,
        origin: Origin,
    },
}

/// In the words of `node:net`.
#[derive(Debug, thiserror::Error)]
pub(crate) enum DialError<'a> {
    #[error("Failed to create TLS context")]
    TlsContext,
    #[error("connect {0} {1}")]
    ConnectUnix(SystemErrno, &'a BStr),
    #[error("connect {errno} {host}:{port}{}", .origin.note())]
    Connect {
        errno: SystemErrno,
        host: &'a BStr,
        port: u16,
        origin: Origin,
    },
    #[error("getaddrinfo {} {}", code_without_prefix(*.0), .1)]
    Lookup(bun_dns_client::Error, &'a BStr),
}

impl Address {
    /// `None` for a dial that was closed and did not fail.
    pub(crate) fn connect_error(&self, code: i32) -> Option<DialError<'_>> {
        let errno = match SystemErrno::init(i64::from(code))? {
            SystemErrno::SUCCESS | SystemErrno::ECANCELED => return None,
            // Windows: what uSockets' probe of a refused socket gets, and the number of the CRT's ECONNREFUSED.
            SystemErrno::ENOTCONN => SystemErrno::ECONNREFUSED,
            errno => errno,
        };
        Some(match self {
            Address::Unix(path) => DialError::ConnectUnix(errno, BStr::new(path)),
            Address::Host { host, port, origin } => DialError::Connect {
                errno,
                host: BStr::new(bun_core::ip_address::strip_ipv6_brackets(host)),
                port: *port,
                origin: *origin,
            },
        })
    }

    pub(crate) fn lookup_error(&self, code: i32) -> Option<DialError<'_>> {
        let (Address::Unix(host) | Address::Host { host, .. }) = self;
        let error = bun_dns::getaddrinfo_error(code)?;
        Some(DialError::Lookup(error, BStr::new(host)))
    }

    pub(crate) fn target(&self) -> uws::ConnectTarget<'_> {
        match self {
            Address::Unix(path) => uws::ConnectTarget::Unix(path),
            Address::Host { host, port, .. } => {
                uws::ConnectTarget::Host(host, i32::from(*port), None)
            }
        }
    }
}
