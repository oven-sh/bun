//! Host name resolution with `GetAddrInfoExW`.

use core::ffi::{c_int, c_void};
use core::mem::offset_of;
use core::ptr::{self, NonNull};
use std::sync::Once;

use super::{DWORD, HANDLE, OVERLAPPED, Win32Error, ws2_32};
use crate::windows_format::addr_info::{encode_name, extract_ip_sockaddr};

#[repr(C)]
struct ADDRINFOEXW {
    ai_flags: c_int,
    ai_family: c_int,
    ai_socktype: c_int,
    ai_protocol: c_int,
    ai_addrlen: usize,
    ai_canonname: *mut u16,
    ai_addr: *mut u8,
    ai_blob: *mut c_void,
    ai_bloblen: usize,
    ai_provider: *mut c_void,
    ai_next: *mut ADDRINFOEXW,
}
const _: () = assert!(size_of::<ADDRINFOEXW>() == 72);
const _: () = assert!(offset_of!(ADDRINFOEXW, ai_addrlen) == 16);
const _: () = assert!(offset_of!(ADDRINFOEXW, ai_addr) == 32);
const _: () = assert!(offset_of!(ADDRINFOEXW, ai_next) == 64);

type CompletionRoutine = unsafe extern "system" fn(DWORD, DWORD, *mut OVERLAPPED);

#[link(name = "ws2_32")]
unsafe extern "system" {
    fn GetAddrInfoExW(
        pName: *const u16,
        pServiceName: *const u16,
        dwNameSpace: DWORD,
        lpNspId: *const c_void,
        hints: *const ADDRINFOEXW,
        ppResult: *mut *mut ADDRINFOEXW,
        timeout: *const c_void,
        lpOverlapped: *mut OVERLAPPED,
        lpCompletionRoutine: Option<CompletionRoutine>,
        lpHandle: *mut HANDLE,
    ) -> c_int;
    fn FreeAddrInfoExW(pAddrInfoEx: *mut ADDRINFOEXW);
}

#[link(name = "rpcrt4")]
unsafe extern "system" {
    safe fn RpcMgmtSetServerStackSize(ThreadStackSize: u32) -> i32;
}

const NI_MAXSERV: usize = 32;
const AI_V4MAPPED: c_int = 0x800;

struct Query {
    host: Option<[u16; AddrInfoList::MAX_NAME_LEN + 1]>,
    service: Option<[u16; NI_MAXSERV]>,
    hints: Option<ADDRINFOEXW>,
}

impl Query {
    fn new(
        host: Option<&[u8]>,
        service: Option<&[u8]>,
        hints: Option<&ws2_32::addrinfo>,
    ) -> Result<Query, c_int> {
        fn encode<const N: usize>(text: &[u8]) -> Result<[u16; N], c_int> {
            let mut buf = [0; N];
            encode_name(text, &mut buf).ok_or(ws2_32::EAI_NONAME)?;
            Ok(buf)
        }
        Ok(Query {
            host: host.map(encode).transpose()?,
            service: service.map(encode).transpose()?,
            hints: hints.map(|hints| ADDRINFOEXW {
                // Only applies to `AF_INET6`, yet makes the lookup of "0.0.0.0" fail for the other families.
                ai_flags: match hints.ai_family {
                    ws2_32::AF_INET6 => hints.ai_flags,
                    _ => hints.ai_flags & !AI_V4MAPPED,
                },
                ai_family: hints.ai_family,
                ai_socktype: hints.ai_socktype,
                ai_protocol: hints.ai_protocol,
                ai_addrlen: 0,
                ai_canonname: ptr::null_mut(),
                ai_addr: ptr::null_mut(),
                ai_blob: ptr::null_mut(),
                ai_bloblen: 0,
                ai_provider: ptr::null_mut(),
                ai_next: ptr::null_mut(),
            }),
        })
    }
}

type Callback = Box<dyn FnOnce(Result<AddrInfoList, c_int>) + Send>;

#[repr(C)]
struct AsyncLookup {
    overlapped: OVERLAPPED,
    list: *mut ADDRINFOEXW,
    query: Query,
    done: Callback,
}

impl AsyncLookup {
    fn start(query: Query, done: Callback) {
        /// The namespace that `GetAddrInfoW` queries.
        const NS_DNS: DWORD = 12;
        static STACK_SIZE: Once = Once::new();
        // Each pending lookup occupies a thread of the process's default pool, which otherwise commits as much stack as the main thread.
        STACK_SIZE.call_once(|| _ = RpcMgmtSetServerStackSize(4096));
        ws2_32::ensure_started();
        let this = bun_core::heap::into_raw(Box::new(AsyncLookup {
            overlapped: bun_core::ffi::zeroed(),
            list: ptr::null_mut(),
            query,
            done,
        }));
        // SAFETY: `this` is live until `complete`, which Winsock calls for a pending lookup only. The names are NUL-terminated.
        unsafe {
            let status = GetAddrInfoExW(
                ((*this).query.host.as_ref()).map_or(ptr::null(), |name| name.as_ptr()),
                ((*this).query.service.as_ref()).map_or(ptr::null(), |name| name.as_ptr()),
                NS_DNS,
                ptr::null(),
                ((*this).query.hints.as_ref()).map_or(ptr::null(), ptr::from_ref),
                &raw mut (*this).list,
                ptr::null(),
                this.cast(),
                Some(Self::complete),
                ptr::null_mut(),
            );
            if status != Win32Error::IO_PENDING.0.into() {
                Self::complete(status as DWORD, 0, this.cast());
            }
        }
    }

    unsafe extern "system" fn complete(status: DWORD, _: DWORD, overlapped: *mut OVERLAPPED) {
        if !cfg!(test) {
            bun_core::Output::Source::configure_thread_no_js();
        }
        // SAFETY: `overlapped` is the first field of the box that `start` gave up, and a lookup ends once.
        let this = unsafe { bun_core::heap::take(overlapped.cast::<AsyncLookup>()) };
        (this.done)(match NonNull::new(this.list) {
            Some(list) if status == 0 => Ok(AddrInfoList(list)),
            _ => Err(status as c_int),
        });
    }
}

/// The list that `GetAddrInfoExW` returns.
pub struct AddrInfoList(NonNull<ADDRINFOEXW>);

impl AddrInfoList {
    pub const MAX_NAME_LEN: usize = 255;

    /// Calls `done` on a thread of the system, or before it returns. `Err` is the `EAI_*` status, or 0 for an empty list.
    pub fn lookup_async(
        host: Option<&[u8]>,
        service: Option<&[u8]>,
        hints: Option<&ws2_32::addrinfo>,
        done: Callback,
    ) {
        match Query::new(host, service, hints) {
            Ok(query) => AsyncLookup::start(query, done),
            Err(status) => done(Err(status)),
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
        // SAFETY: the list is from `GetAddrInfoExW`.
        unsafe { FreeAddrInfoExW(self.0.as_ptr()) }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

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
        let to_vec = |list: AddrInfoList| list.addresses().map(Vec::from).collect();
        let (result_tx, result_rx) = mpsc::channel();
        let done =
            Box::new(move |result: Result<_, _>| result_tx.send(result.map(to_vec)).unwrap());
        AddrInfoList::lookup_async(Some(host), Some(service), Some(&hints), done);
        result_rx.recv().unwrap()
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
