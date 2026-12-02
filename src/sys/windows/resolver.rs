//! Host name resolution with `GetAddrInfoW`.

use core::ffi::c_int;
use core::mem::offset_of;
use core::ptr::{self, NonNull};

use bun_core::ZStr;

use super::{Win32Error, ws2_32};
use crate::windows_format::addr_info::{encode_name, extract_ip_sockaddr};

#[repr(C)]
struct ADDRINFOW {
    ai_flags: c_int,
    ai_family: c_int,
    ai_socktype: c_int,
    ai_protocol: c_int,
    ai_addrlen: usize,
    ai_canonname: *mut u16,
    ai_addr: *mut u8,
    ai_next: *mut ADDRINFOW,
}
const _: () = assert!(size_of::<ADDRINFOW>() == 48);
const _: () = assert!(offset_of!(ADDRINFOW, ai_addrlen) == 16);
const _: () = assert!(offset_of!(ADDRINFOW, ai_addr) == 32);
const _: () = assert!(offset_of!(ADDRINFOW, ai_next) == 40);

#[link(name = "ws2_32")]
unsafe extern "system" {
    fn GetAddrInfoW(
        pNodeName: *const u16,
        pServiceName: *const u16,
        pHints: *const ADDRINFOW,
        ppResult: *mut *mut ADDRINFOW,
    ) -> c_int;
    fn FreeAddrInfoW(pAddrInfo: *mut ADDRINFOW);
}

/// The list that `GetAddrInfoW` returns.
pub struct AddrInfoList(NonNull<ADDRINFOW>);

impl AddrInfoList {
    pub const MAX_NAME_LEN: usize = 255;

    /// `Err` is the `EAI_*` status, or 0 for an empty list.
    pub fn lookup(
        host: Option<&ZStr>,
        service: Option<&ZStr>,
        hints: Option<&ws2_32::addrinfo>,
    ) -> Result<AddrInfoList, c_int> {
        const NI_MAXSERV: usize = 32;
        fn encode<const N: usize>(text: &ZStr) -> Result<[u16; N], c_int> {
            let mut buf = [0; N];
            encode_name(text.as_bytes(), &mut buf).ok_or(ws2_32::EAI_NONAME)?;
            Ok(buf)
        }
        let host = (host.map(encode::<{ AddrInfoList::MAX_NAME_LEN + 1 }>)).transpose()?;
        let service = service.map(encode::<NI_MAXSERV>).transpose()?;
        let hints = hints.map(|hints| ADDRINFOW {
            ai_flags: hints.ai_flags,
            ai_family: hints.ai_family,
            ai_socktype: hints.ai_socktype,
            ai_protocol: hints.ai_protocol,
            ai_addrlen: 0,
            ai_canonname: ptr::null_mut(),
            ai_addr: ptr::null_mut(),
            ai_next: ptr::null_mut(),
        });
        ws2_32::ensure_started();
        let mut list = ptr::null_mut();
        // SAFETY: each argument is null or valid for the call. The names are NUL-terminated.
        let status = unsafe {
            GetAddrInfoW(
                host.as_ref().map_or(ptr::null(), |name| name.as_ptr()),
                service.as_ref().map_or(ptr::null(), |name| name.as_ptr()),
                hints.as_ref().map_or(ptr::null(), ptr::from_ref),
                &raw mut list,
            )
        };
        let err = Win32Error::from_u32(status as u32);
        match NonNull::new(list) {
            Some(list) if status == 0 => Ok(AddrInfoList(list)),
            _ if err == Win32Error::WSAENOBUFS || err.is_out_of_memory() => Err(ws2_32::EAI_MEMORY),
            _ => Err(status),
        }
    }

    /// The bytes of each `sockaddr_in` and `sockaddr_in6`, in list order.
    pub fn addresses(&self) -> impl Iterator<Item = &[u8]> + Clone {
        // SAFETY: the list is live until `drop`.
        let first = unsafe { self.0.as_ref() };
        // SAFETY: `ai_next` is null or the next entry of the list.
        let entries = core::iter::successors(Some(first), |ai| unsafe { ai.ai_next.as_ref() });
        entries.filter(|ai| !ai.ai_addr.is_null()).filter_map(|ai| {
            let len = ai.ai_addrlen.min(size_of::<ws2_32::sockaddr_in6>());
            // SAFETY: `ai_addr` is readable for `ai_addrlen` bytes.
            extract_ip_sockaddr(unsafe { core::slice::from_raw_parts(ai.ai_addr, len) })
        })
    }
}

impl Drop for AddrInfoList {
    fn drop(&mut self) {
        // SAFETY: the list is from `GetAddrInfoW`.
        unsafe { FreeAddrInfoW(self.0.as_ptr()) }
    }
}

#[cfg(test)]
mod tests {
    use bun_core::ZBox;

    use super::ws2_32::{EAI_FAMILY, EAI_NONAME, EAI_SERVICE};
    use super::*;

    fn lookup(host: &[u8], family: c_int) -> Result<Vec<Vec<u8>>, c_int> {
        const AI_NUMERICHOST: c_int = 4;
        lookup_with(host, b"80", family, AI_NUMERICHOST)
    }

    fn lookup_with(
        host: &[u8],
        service: &[u8],
        family: c_int,
        flags: c_int,
    ) -> Result<Vec<Vec<u8>>, c_int> {
        let mut hints: ws2_32::addrinfo = bun_core::ffi::zeroed();
        hints.ai_flags = flags;
        hints.ai_family = family;
        hints.ai_socktype = ws2_32::SOCK_STREAM;
        hints.ai_addrlen = 1;
        hints.ai_next = ptr::dangling_mut();
        let (host, service) = (ZBox::from_bytes(host), ZBox::from_bytes(service));
        let list = AddrInfoList::lookup(Some(&host), Some(&service), Some(&hints))?;
        Ok(list.addresses().map(Vec::from).collect())
    }

    #[test]
    fn resolves_numeric_hosts() {
        let v4 = [2, 0, 0, 80, 127, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0];
        assert_eq!(lookup(b"127.0.0.1", 0), Ok(vec![v4.to_vec()]));

        let mut v6 = [0; 28];
        for (index, byte) in [(0, 23), (3, 80), (8, 0xFE), (9, 0x80), (23, 1), (24, 1)] {
            v6[index] = byte;
        }
        assert_eq!(lookup(b"fe80::1%1", 0), Ok(vec![v6.to_vec()]));
    }

    #[test]
    fn resolves_localhost() {
        let v4 = [2, 0, 0, 80, 127, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0];
        let result = lookup_with(b"localhost", b"80", ws2_32::AF_INET, 0);
        assert_eq!(result, Ok(vec![v4.to_vec()]));
    }

    #[test]
    fn failed_lookup_returns_eai_status() {
        assert_eq!(lookup(b"name", 0), Err(EAI_NONAME));
        assert_eq!(lookup(b"127.0.0.1", 12345), Err(EAI_FAMILY));
        let result = lookup_with(b"127.0.0.1", b"no-such-service", 0, 0);
        assert_eq!(result, Err(EAI_SERVICE));
        assert_eq!(lookup(b"", 0), Err(EAI_NONAME));
        assert_eq!(lookup("\u{FC}".as_bytes(), 0), Err(EAI_NONAME));
    }
}
