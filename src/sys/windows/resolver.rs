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
                ai_flags: hints.ai_flags,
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

    /// SAFETY: the pointers, except a null `overlapped`, stay valid until the lookup has ended, which can be before this returns.
    unsafe fn start(
        this: *const Query,
        list: *mut *mut ADDRINFOEXW,
        overlapped: *mut OVERLAPPED,
        on_complete: Option<CompletionRoutine>,
    ) -> c_int {
        /// The namespace that `GetAddrInfoW` queries.
        const NS_DNS: DWORD = 12;
        ws2_32::ensure_started();
        // SAFETY: fn contract. The names are NUL-terminated.
        unsafe {
            GetAddrInfoExW(
                ((*this).host.as_ref()).map_or(ptr::null(), |name| name.as_ptr()),
                ((*this).service.as_ref()).map_or(ptr::null(), |name| name.as_ptr()),
                NS_DNS,
                ptr::null(),
                ((*this).hints.as_ref()).map_or(ptr::null(), ptr::from_ref),
                list,
                ptr::null(),
                overlapped,
                on_complete,
                ptr::null_mut(),
            )
        }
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
        static STACK_SIZE: Once = Once::new();
        // Each pending lookup occupies a thread of the process's default pool, which otherwise commits as much stack as the main thread.
        STACK_SIZE.call_once(|| _ = RpcMgmtSetServerStackSize(4096));
        let this = bun_core::heap::into_raw(Box::new(AsyncLookup {
            overlapped: bun_core::ffi::zeroed(),
            list: ptr::null_mut(),
            query,
            done,
        }));
        // SAFETY: `this` is live until `complete`, which Winsock calls for a pending lookup only.
        unsafe {
            let (query, list) = (&raw const (*this).query, &raw mut (*this).list);
            let status = Query::start(query, list, this.cast(), Some(Self::complete));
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
        (this.done)(AddrInfoList::from_result(status as c_int, this.list));
    }
}

/// The list that `GetAddrInfoExW` returns.
pub struct AddrInfoList(NonNull<ADDRINFOEXW>);

impl AddrInfoList {
    pub const MAX_NAME_LEN: usize = 255;

    /// Blocking. `Err` is the `EAI_*` status, or 0 for an empty list.
    pub fn lookup(
        host: Option<&[u8]>,
        service: Option<&[u8]>,
        hints: Option<&ws2_32::addrinfo>,
    ) -> Result<Self, c_int> {
        let query = Query::new(host, service, hints)?;
        let mut list = ptr::null_mut();
        // SAFETY: without an `OVERLAPPED` the lookup has ended when the call returns.
        let status =
            unsafe { Query::start(&raw const query, &raw mut list, ptr::null_mut(), None) };
        Self::from_result(status, list)
    }

    /// `done` gets what [`lookup`](Self::lookup) returns, on a thread of the system or before this returns.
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

    fn from_result(status: c_int, list: *mut ADDRINFOEXW) -> Result<Self, c_int> {
        match NonNull::new(list) {
            Some(list) if status == 0 => Ok(Self(list)),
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
        lookup_with_flags(host, family, AI_NUMERICHOST)
    }

    fn lookup_with_flags(host: &[u8], family: c_int, flags: c_int) -> Result<Vec<Vec<u8>>, c_int> {
        let mut hints: ws2_32::addrinfo = bun_core::ffi::zeroed();
        hints.ai_flags = flags;
        hints.ai_family = family;
        hints.ai_socktype = ws2_32::SOCK_STREAM;
        hints.ai_addrlen = 1;
        hints.ai_next = ptr::dangling_mut();
        let to_vec = |list: AddrInfoList| list.addresses().map(Vec::from).collect();
        let result = AddrInfoList::lookup(Some(host), Some(b"80"), Some(&hints)).map(to_vec);
        let (result_tx, result_rx) = mpsc::channel();
        let done =
            Box::new(move |result: Result<_, _>| result_tx.send(result.map(to_vec)).unwrap());
        AddrInfoList::lookup_async(Some(host), Some(b"80"), Some(&hints), done);
        assert_eq!(result_rx.recv().unwrap(), result);
        result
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
        let result = lookup_with_flags(b"localhost", ws2_32::AF_INET, 0);
        assert_eq!(result, Ok(vec![v4.to_vec()]));
    }

    #[test]
    fn failed_lookup_returns_eai_status() {
        assert_eq!(lookup(b"name", 0), Err(EAI_NONAME));
        assert_eq!(lookup(b"127.0.0.1", 12345), Err(EAI_FAMILY));
        let result = AddrInfoList::lookup(Some(b"127.0.0.1"), Some(b"no-such-service"), None);
        assert_eq!(result.err(), Some(EAI_SERVICE));
        assert_eq!(lookup(b"", 0), Err(EAI_NONAME));
        assert_eq!(lookup("\u{FC}".as_bytes(), 0), Err(EAI_NONAME));
    }
}
