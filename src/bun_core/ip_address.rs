//! IP-address parsing and printing shared by URL/host handling and the DNS backends.

use core::net::{IpAddr, Ipv4Addr, Ipv6Addr};

#[cfg(proof)]
mod proof;

/// The one place this module touches C.
#[cfg(not(windows))]
mod sys {
    use core::ffi::{c_char, c_int, c_void};

    use crate::ZStr;

    unsafe extern "C" {
        fn inet_aton(cp: *const c_char, addr: *mut c_void) -> c_int;
    }

    /// BSD `inet_aton(3)`, which unlike `inet_pton` takes the shorthand forms (`127.1`, `0x7f000001`) that `getaddrinfo` accepts.
    pub(super) fn aton(src: &ZStr, dst: &mut [u8; 4]) -> bool {
        // SAFETY: `src` is NUL-terminated (`ZStr`); `dst` is an `in_addr`.
        unsafe { inet_aton(src.as_ptr(), dst.as_mut_ptr().cast()) != 0 }
    }
}

/// Whether `input` is an IP literal: `net.isIP` without a `%zone`.
pub fn is_ip_address(input: &[u8]) -> bool {
    parse_strict(input).is_some()
}

/// A strict parse, never a `contains(':')` heuristic — that mis-bracketed Windows paths like `C:/Windows/Temp/…` as `unix://[C:/…]`.
pub fn is_ipv6_address(input: &[u8]) -> bool {
    parse_strict_v6(input).is_some()
}

/// A dotted quad or an IPv6 address and nothing else, the same on every platform: no `10`, `127.1`, `0x7f000001`, zero-padded octets or trailing `/bits`.
#[inline(never)]
pub fn parse_strict(input: &[u8]) -> Option<IpAddr> {
    // The longest literal is "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255", so a longer host is never scanned.
    if input.len() > 45 {
        return None;
    }
    crate::fmt::parse_ascii::<IpAddr>(input)
}

/// The IPv6 half of [`parse_strict`], for a caller that has no use for a dotted quad.
fn parse_strict_v6(input: &[u8]) -> Option<Ipv6Addr> {
    if input.len() > 45 {
        return None;
    }
    crate::fmt::parse_ascii::<Ipv6Addr>(input)
}

/// An IPv6 address with a zone id: `fe80::1%eth0` is the address `fe80::1` and the zone `eth0`. The split is at the first `%`, and the address is in the strict form of `parse_strict`. The zone names an interface of this machine: it is not part of the address, and it is not checked here.
fn parse_zoned_ipv6(input: &[u8]) -> Option<(Ipv6Addr, &[u8])> {
    let (address, zone) = crate::strings::split_once_char(input, b'%')?;
    Some((parse_strict_v6(address)?, zone))
}

/// libuv's `uv_inet_pton` for either family, which Node.js reads an address with: `parse_strict`, or an IPv6 address up to the first `%`. The text is a C string there, so it ends at a NUL.
pub fn parse_uv_inet_pton(input: &[u8]) -> Option<IpAddr> {
    if let Some(ip) = parse_strict(input) {
        return Some(ip);
    }
    let text = match crate::strings::split_once_char(input, 0) {
        Some((text, _)) => {
            if let Some(ip) = parse_strict(text) {
                return Some(ip);
            }
            text
        }
        None => input,
    };
    Some(IpAddr::V6(parse_zoned_ipv6(text)?.0))
}

/// An IPv6 host with a zone id. Node.js's `net.isIP` takes the zone only when it is one or more of letters, digits, `-`, `.` and `:`.
pub fn parse_zoned_ipv6_host(host: &[u8]) -> Option<Ipv6Addr> {
    let (address, zone) = parse_zoned_ipv6(host)?;
    let is_zone_id = !zone.is_empty()
        && zone
            .iter()
            .all(|&b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b':'));
    is_zone_id.then_some(address)
}

/// Whether Node.js's `net.isIP` takes `host`: `is_ip_address`, or `parse_zoned_ipv6_host`. The TLS name check matches such a host on the IP SANs of the certificate, and RFC 6066 takes no such host as SNI.
pub fn is_ip_host(host: &[u8]) -> bool {
    is_ip_address(host) || parse_zoned_ipv6_host(host).is_some()
}

/// Parses what the platform resolver treats as a numeric host: dotted-quad, IPv6 (an optional `%zone` is stripped, not validated), and the `inet_aton` shorthand `getaddrinfo` accepts but `is_ip_address` rejects (`127.1`, `2130706433`, `0x7f000001`, `0177.0.0.1`). The Windows resolver reads no shorthand.
pub fn to_ip_address(input: &[u8]) -> Option<IpAddr> {
    // A `%zone` suffix belongs to a numeric v6 host; resolving the zone is the caller's business.
    let head = crate::strings::index_of_char_usize(input, b'%').unwrap_or(input.len());
    if let Some(v6) = parse_strict_v6(&input[..head]) {
        return Some(IpAddr::V6(v6));
    }
    #[cfg(windows)]
    {
        parse_strict(input)
    }
    #[cfg(not(windows))]
    {
        let mut buf = [0u8; 512];
        if input.is_empty() || input.len() >= buf.len() {
            return None;
        }
        buf[..input.len()].copy_from_slice(input);
        let input_z = crate::ZStr::nul_terminate(&mut buf, input.len());
        let mut v4 = [0u8; 4];
        // `inet_aton` stops at whitespace or a NUL and reads what comes before.
        (sys::aton(input_z, &mut v4)
            && crate::strings::index_of_any(input, b" \t\n\r\x0b\x0c\0").is_none())
        .then(|| IpAddr::V4(Ipv4Addr::from(v4)))
    }
}

/// A host as URLs and `host:port` strings write it keeps an IPv6 literal's
/// brackets; resolvers, certificates and SNI name the bare address.
/// `[::1]` -> `::1` (a `%zone` stays). Anything else in brackets, such as
/// `[example.com]`, passes through verbatim, as in Node.
pub fn strip_ipv6_brackets(host: &[u8]) -> &[u8] {
    if let [b'[', inner @ .., b']'] = host {
        if to_ip_address(inner).is_some_and(|ip| ip.is_ipv6()) {
            return inner;
        }
    }
    host
}

/// An address as BIND's and libuv's `inet_ntop` print it. `Display` of `Ipv6Addr` differs for `::1.2.3.4`.
#[derive(Clone, Copy)]
#[mordant::invariant(self.len <= 39)]
pub struct IpText {
    bytes: [u8; Self::MAX_LEN],
    len: u8,
}

impl IpText {
    pub const MAX_LEN: usize = "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff".len();

    #[mordant::ensures(match ip {
        IpAddr::V4(it) => proof::written(&result).same(&proof::dotted(it.octets().view(), int(4))),
        IpAddr::V6(_) => true,
    })]
    pub fn new(ip: IpAddr) -> Self {
        let mut text = Self {
            bytes: [0; Self::MAX_LEN],
            len: 0,
        };
        match ip {
            IpAddr::V4(ip) => text.push_v4(ip),
            IpAddr::V6(ip) => text.push_v6(ip),
        }
        text
    }

    #[mordant::requires(self.len < 39)]
    #[mordant::ensures(self.len == old(self.len) + 1)]
    #[mordant::ensures(proof::written(self).same(&old(proof::written(self)).push(byte)))]
    fn push(&mut self, byte: u8) {
        self.bytes[usize::from(self.len)] = byte;
        self.len += 1;
    }

    #[mordant::requires(self.len <= 24)]
    #[mordant::ensures(proof::appends(old(proof::written(self)), self, ip, int(4)))]
    fn push_v4(&mut self, ip: Ipv4Addr) {
        #[mordant::invariant(int(self.len) <= int(old(self.len)) + proof::most(iterations(), 3))]
        #[mordant::invariant(proof::appends(old(proof::written(self)), self, ip, iterations()))]
        for (i, octet) in ip.octets().into_iter().enumerate() {
            #[mordant::by(proof::three_figures(octet))]
            if i != 0 {
                self.push(b'.');
            }
            if octet >= 100 {
                self.push(b'0' + octet / 100);
            }
            if octet >= 10 {
                self.push(b'0' + octet / 10 % 10);
            }
            self.push(b'0' + octet % 10);
        }
    }

    #[mordant::requires(self.len == 0)]
    fn push_v6(&mut self, ip: Ipv6Addr) {
        let segments = ip.segments();
        let (mut zeros, mut run_start) = (0..0, 0);
        #[mordant::invariant(int(run_start) <= iterations() && int(zeros.end) <= iterations())]
        #[mordant::invariant(zeros.start < zeros.end || zeros.end == 0)]
        for (i, &segment) in segments.iter().enumerate() {
            if segment != 0 {
                run_start = i + 1;
            } else if i + 1 - run_start > zeros.len().max(1) {
                zeros = run_start..i + 1;
            }
        }
        let ends_in_v4 = zeros == (0..6) || (zeros == (0..5) && segments[5] == 0xffff);

        #[mordant::invariant(int(self.len) <= proof::most(iterations(), 4))]
        #[mordant::invariant(implies!(
            int(zeros.start) < iterations() && iterations() <= int(zeros.end),
            int(self.len) <= 5 * int(zeros.start) + 1
        ))]
        #[mordant::invariant(implies!(ends_in_v4, iterations() <= 6 && self.len <= 6))]
        for (i, &segment) in segments.iter().enumerate() {
            if zeros.contains(&i) {
                if i == zeros.start {
                    self.push(b':');
                }
                continue;
            }
            if i != 0 {
                self.push(b':');
            }
            if i == 6 && ends_in_v4 {
                return self.push_v4(Ipv4Addr::from_bits(ip.to_bits() as u32));
            }
            let digits = (segment | 1).ilog2() / 4 + 1;
            #[mordant::by(let before = int(self.len))]
            #[mordant::invariant(int(self.len) == before + iterations())]
            for digit in (0..digits).rev() {
                self.push(b"0123456789abcdef"[usize::from(segment >> (digit * 4) & 15)]);
            }
        }
        if zeros.end == segments.len() {
            self.push(b':');
        }
    }
}

impl core::ops::Deref for IpText {
    type Target = [u8];

    #[mordant::ensures(result.view().same(&proof::written(self)))]
    fn deref(&self) -> &[u8] {
        &self.bytes[..usize::from(self.len)]
    }
}

impl core::fmt::Display for IpText {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        bstr::BStr::new(&**self).fmt(f)
    }
}
