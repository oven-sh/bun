#![warn(unused_must_use)]

use core::ffi::c_int;
use core::net::SocketAddr;
#[cfg(not(windows))]
use core::ptr::{self, NonNull};
use core::sync::atomic::{AtomicU8, Ordering};

use bun_core::String as BunString;
#[cfg(not(windows))]
use bun_core::ZStr;
use bun_core::ip_address::IpText;
use bun_dns_client::Error;
// `bun_wyhash` exports `Wyhash11` (iterative init/update/final_ surface).
// Hash is in-memory dedupe only — algorithm identity is not load-bearing.
use bun_wyhash::Wyhash11 as Wyhash;

// `libc` does not expose winsock types/constants on Windows; route every
// `libc::AF_*` / `addrinfo` reference through this shim.
#[cfg(not(windows))]
mod sock {
    pub use libc::addrinfo;
    pub(crate) use libc::{
        AF_INET, AF_INET6, IPPROTO_TCP, IPPROTO_UDP, SO_RCVBUF, SOCK_DGRAM, SOCK_STREAM,
        SOL_SOCKET, TCP_NODELAY, freeaddrinfo, getaddrinfo, getnameinfo,
    };
    #[cfg(target_os = "freebsd")]
    pub(crate) use libc::{IPPROTO_IPV6, IPV6_V6ONLY};
}
#[cfg(windows)]
mod sock {
    pub use bun_windows_sys::ws2_32::addrinfo;
    pub(crate) use bun_windows_sys::ws2_32::{
        AF_INET, AF_INET6, IPPROTO_IPV6, IPPROTO_TCP, IPPROTO_UDP, IPV6_V6ONLY, SO_RANDOMIZE_PORT,
        SO_RCVBUF, SOCK_DGRAM, SOCK_STREAM, SOL_SOCKET, TCP_NODELAY, getnameinfo,
    };
}

pub mod os;

pub use bun_dns_client::Family;
#[cfg(windows)]
pub use bun_sys::windows::AddrInfoList;
pub use sock::addrinfo;

/// What `getaddrinfo` returns.
#[cfg(not(windows))]
pub struct AddrInfoList(NonNull<addrinfo>);

#[cfg(not(windows))]
impl AddrInfoList {
    /// `Err` is the `EAI_*` status, or 0 for an empty list.
    pub fn lookup(
        host: Option<&ZStr>,
        service: Option<&ZStr>,
        hints: Option<&addrinfo>,
    ) -> Result<Self, c_int> {
        let mut list = ptr::null_mut();
        // SAFETY: each argument is null or valid for the call.
        let status = unsafe {
            sock::getaddrinfo(
                host.map_or(ptr::null(), ZStr::as_ptr),
                service.map_or(ptr::null(), ZStr::as_ptr),
                hints.map_or(ptr::null(), ptr::from_ref),
                &raw mut list,
            )
        };
        // `list` is unspecified on failure.
        match NonNull::new(list) {
            Some(list) if status == 0 => Ok(Self(list)),
            _ => Err(status),
        }
    }

    pub fn addresses(&self) -> Addresses<'_> {
        // SAFETY: live until `drop`.
        Addresses(Some(unsafe { self.0.as_ref() }))
    }
}

#[cfg(not(windows))]
impl Drop for AddrInfoList {
    fn drop(&mut self) {
        // SAFETY: from `getaddrinfo`.
        unsafe { sock::freeaddrinfo(self.0.as_ptr()) }
    }
}

/// Iterator over the bytes of each non-null `ai_addr` of a `getaddrinfo` result.
#[cfg(not(windows))]
#[derive(Clone)]
pub struct Addresses<'a>(Option<&'a addrinfo>);

#[cfg(not(windows))]
impl<'a> Iterator for Addresses<'a> {
    type Item = &'a [u8];

    fn next(&mut self) -> Option<&'a [u8]> {
        loop {
            let entry = self.0?;
            // SAFETY: `ai_next` is null or the next entry of the list.
            self.0 = unsafe { entry.ai_next.as_ref() };
            if !entry.ai_addr.is_null() {
                let (addr, len) = (entry.ai_addr.cast::<u8>(), entry.ai_addrlen as usize);
                // SAFETY: `getaddrinfo` initialized `ai_addrlen` bytes at `ai_addr`.
                return Some(unsafe { core::slice::from_raw_parts(addr, len) });
            }
        }
    }
}

#[cfg(unix)]
mod eai {
    use core::ffi::c_int;
    pub(crate) use libc::{EAI_AGAIN as AGAIN, EAI_FAIL as FAIL, EAI_NONAME as NONAME};

    // `libc` lacks these.
    pub(crate) const ADDRFAMILY: c_int = if cfg!(target_os = "linux") { -9 } else { 1 };
    pub(crate) const NODATA: c_int = if cfg!(target_os = "linux") { -5 } else { 7 };
    #[cfg(target_env = "gnu")]
    pub(crate) const IDN_ENCODE: c_int = -105;
}
#[cfg(windows)]
mod eai {
    pub(crate) use bun_windows_sys::ws2_32::{
        EAI_AGAIN as AGAIN, EAI_FAIL as FAIL, EAI_NONAME as NONAME,
    };
}

/// `status` is an `EAI_*`, or 0.
#[cfg(unix)]
pub fn getaddrinfo_error(status: c_int) -> Option<Error> {
    Some(match status {
        0 => return None,
        // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/internal/errors.js#L807-L815
        eai::NODATA | eai::NONAME => Error::ENOTFOUND,
        eai::ADDRFAMILY | libc::EAI_FAMILY => Error::EBADFAMILY,
        eai::AGAIN => Error::EAI_AGAIN,
        eai::FAIL => Error::EBADRESP,
        #[cfg(target_env = "gnu")]
        eai::IDN_ENCODE => Error::EBADSTR,
        libc::EAI_BADFLAGS => Error::EBADFLAGS,
        libc::EAI_MEMORY => Error::ENOMEM,
        libc::EAI_SERVICE => Error::ESERVICE,
        #[cfg(any(target_os = "linux", target_os = "android"))]
        libc::EAI_SOCKTYPE => Error::ECONNREFUSED,
        libc::EAI_SYSTEM => Error::ESERVFAIL,
        _ => Error::ENOTIMP,
    })
}

/// `status` is an `EAI_*`, or 0.
#[cfg(windows)]
pub fn getaddrinfo_error(status: c_int) -> Option<Error> {
    use bun_windows_sys::ws2_32;
    Some(match status {
        0 => return None,
        eai::AGAIN => Error::EAI_AGAIN,
        ws2_32::EAI_BADFLAGS => Error::EBADFLAGS,
        ws2_32::EAI_FAMILY => Error::EBADFAMILY,
        ws2_32::EAI_MEMORY => Error::ENOMEM,
        ws2_32::EAI_SERVICE => Error::ESERVICE,
        ws2_32::EAI_SOCKTYPE => Error::ECONNREFUSED,
        ws2_32::WSA_E_CANCELLED => Error::ECANCELLED,
        _ => Error::ENOTFOUND,
    })
}

/// libuv's `UV_EAI_NONAME`, the `errno` Node reports with getaddrinfo's `ENOTFOUND`.
pub const UV_EAI_NONAME: c_int = -3008;

/// The `errno` Node reports for libc's getaddrinfo(3) `status`, libuv's `UV_EAI_*`: https://github.com/libuv/libuv/blob/v1.51.0/include/uv/errno.h#L33-L46
#[cfg(unix)]
pub fn getaddrinfo_uv_errno(status: c_int) -> Option<c_int> {
    Some(match status {
        eai::ADDRFAMILY => -3000,
        eai::AGAIN => Error::EAI_AGAIN as c_int,
        libc::EAI_BADFLAGS => -3002,
        eai::FAIL => -3004,
        libc::EAI_FAMILY => -3005,
        libc::EAI_MEMORY => -3006,
        eai::NODATA => -3007,
        eai::NONAME => UV_EAI_NONAME,
        libc::EAI_SERVICE => -3010,
        #[cfg(any(target_os = "linux", target_os = "android"))]
        libc::EAI_SOCKTYPE => -3011,
        _ => return None,
    })
}

/// `status` is Winsock's, which [`getaddrinfo_error`] turns into `ENOTFOUND` whatever it is.
#[cfg(windows)]
pub fn getaddrinfo_uv_errno(status: c_int) -> Option<c_int> {
    (status != 0).then_some(UV_EAI_NONAME)
}

/// What [`getaddrinfo_error`] takes for the `EAI_*` called `name`.
pub fn getaddrinfo_status_by_name(name: &[u8]) -> Option<c_int> {
    match name {
        b"EAI_AGAIN" => Some(eai::AGAIN),
        b"EAI_FAIL" => Some(eai::FAIL),
        b"EAI_NONAME" => Some(eai::NONAME),
        _ => None,
    }
}

#[cfg(windows)]
pub const AI_V4MAPPED: c_int = 2048;
#[cfg(not(windows))]
pub const AI_V4MAPPED: c_int = libc::AI_V4MAPPED;

#[cfg(windows)]
pub const AI_ADDRCONFIG: c_int = 1024;
#[cfg(not(windows))]
pub const AI_ADDRCONFIG: c_int = libc::AI_ADDRCONFIG;

#[cfg(windows)]
pub const AI_ALL: c_int = 256;
#[cfg(not(windows))]
pub const AI_ALL: c_int = libc::AI_ALL;

#[derive(Default)]
pub struct GetAddrInfo {
    pub name: Box<[u8]>,
    pub port: u16,
    pub options: Options,
}

impl GetAddrInfo {
    pub fn hash(&self) -> u64 {
        let mut hasher = Wyhash::init(0);
        hasher.update(&self.port.to_ne_bytes());
        hasher.update(&self.options.to_packed_bytes());
        hasher.update(&self.name);

        hasher.final_()
    }
}

// Hashed as a packed u64 — bit layout: family:2, socktype:2, protocol:2,
// backend:2, flags:32 (AI_*), _:24. Represented here as a plain struct
// because every use site reads fields by name; only `hash()` cares about
// the raw bytes, which `to_packed_bytes` reconstructs in that exact layout.
#[derive(Clone, Copy)]
pub struct Options {
    pub family: Family,
    /// Leaving this unset leads to many duplicate addresses returned.
    /// Node hardcodes to `SOCK_STREAM`.
    /// There don't seem to be any issues in Node's repo about this
    /// So I think it's likely that nobody actually needs `SOCK_DGRAM` as a flag
    /// https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/src/cares_wrap.cc#L1609
    pub socktype: SocketType,
    pub protocol: Protocol,
    pub backend: Backend,
    pub flags: c_int, // AI_* packed flags
}

impl Default for Options {
    fn default() -> Self {
        Self {
            family: Family::Unspecified,
            socktype: SocketType::Stream,
            protocol: Protocol::Unspecified,
            backend: Backend::default(),
            flags: 0,
        }
    }
}

impl Options {
    pub fn to_libc(self) -> Option<sock::addrinfo> {
        if self.family == Family::Unspecified
            && self.socktype == SocketType::Unspecified
            && self.protocol == Protocol::Unspecified
            && self.flags == 0
        {
            return None;
        }

        let mut hints: sock::addrinfo = bun_core::ffi::zeroed();

        hints.ai_family = match self.family {
            Family::Unspecified => 0,
            Family::Inet => sock::AF_INET,
            Family::Inet6 => sock::AF_INET6,
        };
        hints.ai_socktype = self.socktype.to_libc();
        hints.ai_protocol = self.protocol.to_libc();
        hints.ai_flags = self.flags;
        Some(hints)
    }

    /// Reconstructs the packed u64 byte layout for hashing.
    fn to_packed_bytes(self) -> [u8; 8] {
        let low: u8 = (self.family as u8 & 0b11)
            | ((self.socktype as u8 & 0b11) << 2)
            | ((self.protocol as u8 & 0b11) << 4)
            | ((self.backend as u8 & 0b11) << 6);
        let mut out = [0u8; 8];
        out[0] = low;
        out[1..5].copy_from_slice(&(self.flags as u32).to_ne_bytes());
        // out[5..8] is the u24 padding = 0
        out
    }
}

// Only consumed by the *_jsc extension fns; messages come from
// `strum::IntoStaticStr` (variant name == message).
#[derive(Debug, strum::IntoStaticStr)]
pub enum OptionsFromJsError {
    InvalidFamily,
    InvalidSocketType,
    InvalidProtocol,
    InvalidBackend,
    InvalidFlags,
}

bun_core::comptime_string_map! {
    pub static FAMILY_MAP: Family = {
        b"IPv4" => Family::Inet,
        b"IPv6" => Family::Inet6,
        b"ipv4" => Family::Inet,
        b"ipv6" => Family::Inet6,
        b"any"  => Family::Unspecified,
    };
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SocketType {
    Unspecified,
    Stream,
    Dgram,
}

bun_core::comptime_string_map! {
    pub static SOCKET_TYPE_MAP: SocketType = {
        b"stream" => SocketType::Stream,
        b"dgram"  => SocketType::Dgram,
        b"tcp"    => SocketType::Stream,
        b"udp"    => SocketType::Dgram,
    };
}

impl SocketType {
    pub(crate) fn to_libc(self) -> i32 {
        match self {
            SocketType::Unspecified => 0,
            SocketType::Stream => sock::SOCK_STREAM,
            SocketType::Dgram => sock::SOCK_DGRAM,
        }
    }
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    Unspecified,
    Tcp,
    Udp,
}

bun_core::comptime_string_map! {
    pub static PROTOCOL_MAP: Protocol = {
        b"tcp" => Protocol::Tcp,
        b"udp" => Protocol::Udp,
    };
}

impl Protocol {
    pub(crate) fn to_libc(self) -> i32 {
        match self {
            Protocol::Unspecified => 0,
            Protocol::Tcp => sock::IPPROTO_TCP,
            Protocol::Udp => sock::IPPROTO_UDP,
        }
    }
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    CAres,
    System,
    Libc,
}

bun_core::comptime_string_map! {
    pub static BACKEND_LABEL: Backend = {
        b"c-ares"      => Backend::CAres,
        b"c_ares"      => Backend::CAres,
        b"cares"       => Backend::CAres,
        b"async"       => Backend::CAres,
        b"libc"        => Backend::Libc,
        b"system"      => Backend::System,
        b"getaddrinfo" => Backend::Libc,
    };
}

impl Backend {
    #[cfg(any(target_os = "macos", windows))]
    pub const fn default() -> Backend {
        Backend::System
    }

    // Android: the nameservers are known to netd, which bionic's getaddrinfo asks.
    #[cfg(all(not(any(target_os = "macos", windows)), target_os = "android"))]
    pub const fn default() -> Backend {
        Backend::System
    }

    #[cfg(all(not(any(target_os = "macos", windows)), not(target_os = "android")))]
    pub const fn default() -> Backend {
        Backend::CAres
    }
}

pub type Address = bun_sys::net::Address;

pub struct GetAddrInfoResult {
    pub address: Address,
    pub ttl: u32,
}

pub type ResultList = Vec<GetAddrInfoResult>;

pub fn to_result_list(addr_info: &AddrInfoList) -> ResultList {
    let addresses = addr_info.addresses();
    let mut list = ResultList::with_capacity(addresses.clone().count());
    list.extend(addresses.map(|address| GetAddrInfoResult {
        address: Address::from_bytes(address),
        // no TTL in POSIX getaddrinfo()
        ttl: 0,
    }));
    list
}

pub fn address_to_string(address: &Address) -> BunString {
    #[cfg(unix)]
    if let Some(un) = address.as_un() {
        return BunString::clone_latin1(bun_core::slice_as_bytes(&un.sun_path));
    }
    match address.to_socket_addr() {
        Some(SocketAddr::V6(v6)) if v6.scope_id() != 0 => {
            let ip = IpText::new((*v6.ip()).into());
            BunString::create_format(format_args!("{ip}%{}", v6.scope_id()))
        }
        Some(address) => BunString::clone_latin1(&IpText::new(address.ip())),
        None => BunString::EMPTY,
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Order — DNS result ordering (verbatim/ipv4first/ipv6first).
//
// Moved down from `bun_runtime::api::dns::Resolver::Order`: `cli`
// (repl_command, Arguments)
// needs `Order::from_string_or_die` to parse `--dns-result-order` before the
// runtime exists. The `toJS` method stays in tier-6 (`bun_runtime::dns_jsc`)
// as an extension; only the pure enum + string parsing live here.
// ──────────────────────────────────────────────────────────────────────────

#[repr(u8)]
#[derive(Copy, Clone, Default, Eq, PartialEq, strum::IntoStaticStr)]
pub enum Order {
    #[strum(serialize = "verbatim")]
    #[default]
    Verbatim = 0,
    #[strum(serialize = "ipv4first")]
    Ipv4first = 4,
    #[strum(serialize = "ipv6first")]
    Ipv6first = 6,
}

bun_core::comptime_string_map! {
    pub(crate) static ORDER_MAP: Order = {
        b"verbatim"  => Order::Verbatim,
        b"ipv4first" => Order::Ipv4first,
        b"ipv6first" => Order::Ipv6first,
        b"0"         => Order::Verbatim,
        b"4"         => Order::Ipv4first,
        b"6"         => Order::Ipv6first,
    };
}

impl Order {
    pub fn from_string(order: &[u8]) -> Option<Order> {
        ORDER_MAP.get(order).copied()
    }

    pub fn from_string_or_die(order: &[u8]) -> Order {
        Self::from_string(order).unwrap_or_else(|| {
            bun_core::pretty_errorln!("<r><red>error<r><d>:<r> Invalid DNS result order.");
            bun_core::Global::exit(1)
        })
    }

    /// The address family `fetch()` and `Bun.connect()` dial first. Process-wide, like the DNS cache they share, and set only by the CLI flag and the main thread.
    pub fn for_connect() -> Order {
        match CONNECT_ORDER.load(Ordering::SeqCst) {
            4 => Order::Ipv4first,
            6 => Order::Ipv6first,
            _ => Order::Verbatim,
        }
    }

    pub fn set_for_connect(order: Order) {
        CONNECT_ORDER.store(order as u8, Ordering::SeqCst);
    }
}

static CONNECT_ORDER: AtomicU8 = AtomicU8::new(Order::Verbatim as u8);

/// A numeric address, or a host name within the RFC 1035 limits made of the bytes
/// `bun_dns_client` allows in one or of non-ASCII bytes (UTF-8 mDNS names).
pub fn is_valid_hostname(name: &[u8]) -> bool {
    let is_hostname_byte = |b: u8| bun_dns_client::is_hostname_byte(b) || !b.is_ascii();
    if name.is_empty() || bun_core::strings::contains_char(name, 0) {
        return false;
    }
    if bun_core::ip_address::to_ip_address(name).is_some() {
        return true;
    }
    let name = name.strip_suffix(b".").unwrap_or(name);
    if name.is_empty() || name.len() > 253 {
        return false;
    }
    bun_core::strings::split(name, b".")
        .all(|label| (1..=63).contains(&label.len()) && label.iter().all(|&b| is_hostname_byte(b)))
}

/// UTS #46 ToASCII. `None` if `name` is already ASCII or does not convert to a valid host name.
#[cfg(windows)]
pub fn to_ascii(name: &[u8]) -> Option<Vec<u8>> {
    unsafe extern "C" {
        /// Empty when `domain` does not convert.
        safe fn Bun__idnaToASCII(domain: &BunString) -> BunString;
    }
    if name.len() > AddrInfoList::MAX_NAME_LEN || bun_core::strings::is_all_ascii(name) {
        return None;
    }
    let ascii = Bun__idnaToASCII(&bun_core::StringView::borrow_utf8(name)).to_owned_slice();
    let is_dns_name =
        bun_core::ip_address::to_ip_address(&ascii).is_none() && !has_numeric_last_label(&ascii);
    (is_dns_name && is_valid_hostname(&ascii)).then_some(ascii)
}

/// https://url.spec.whatwg.org/#ends-in-a-number-checker
#[cfg(windows)]
fn has_numeric_last_label(name: &[u8]) -> bool {
    let name = name.strip_suffix(b".").unwrap_or(name);
    let last_dot = bun_core::strings::last_index_of_char(name, b'.');
    match &name[last_dot.map_or(0, |dot| dot + 1)..] {
        [b'0', b'x', digits @ ..] => digits.iter().all(u8::is_ascii_hexdigit),
        digits => digits.iter().all(u8::is_ascii_digit),
    }
}

/// The process-wide DNS
/// cache lives in `bun_runtime` (it owns the resolver backends + JSC
/// stat counters). `bun_install` reaches it via a link-time extern
/// rather than a `bun_runtime` crate dep, which would cycle.
pub mod internal {
    use core::ffi::c_void;

    unsafe extern "Rust" {
        /// `bun.dns.internal.prefetch` — kick off an async DNS resolution for
        /// `(hostname, port)` so the result is cached by the time the connect
        /// path needs it. The resolver/event-loop machinery lives in
        /// `bun_runtime::dns_jsc::internal::prefetch`; lower-tier crates
        /// (`bun_install`) reach it via this link-time extern to avoid a crate
        /// cycle. Defined `#[no_mangle]` in `bun_runtime::dns_jsc`.
        fn __bun_dns_prefetch(loop_: *const c_void, hostname: &[u8], port: u16);
    }

    #[inline]
    pub fn prefetch<L>(loop_: *const L, hostname: &[u8], port: u16) {
        // SAFETY: link-time extern of this signature. The macOS body dereferences
        // `loop_`, for which the one caller passes its live uws loop.
        unsafe { __bun_dns_prefetch(loop_.cast::<c_void>(), hostname, port) }
    }
}
