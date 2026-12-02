//! Host name resolution with `GetAddrInfoW`.

use core::ffi::{c_int, c_void};
use core::mem::offset_of;
use core::ptr::{self, NonNull};
use std::sync::OnceLock;

use super::{BOOL, DWORD, ws2_32};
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

#[repr(C)]
struct TP_POOL_STACK_INFORMATION {
    StackReserve: usize,
    StackCommit: usize,
}

#[repr(C)]
struct TP_CALLBACK_ENVIRON_V3 {
    Version: DWORD,
    Pool: usize,
    unused: [usize; 5],
    Flags: DWORD,
    CallbackPriority: DWORD,
    Size: DWORD,
}
const _: () = assert!(size_of::<TP_CALLBACK_ENVIRON_V3>() == 72);

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateThreadpool(reserved: *const c_void) -> usize;
    fn SetThreadpoolThreadMaximum(ptpp: usize, cthrdMost: DWORD);
    fn SetThreadpoolStackInformation(ptpp: usize, ptpsi: &TP_POOL_STACK_INFORMATION) -> BOOL;
    fn TrySubmitThreadpoolCallback(
        pfns: unsafe extern "system" fn(*mut c_void, *mut c_void),
        pv: *mut c_void,
        pcbe: &TP_CALLBACK_ENVIRON_V3,
    ) -> BOOL;
}

/// A lookup occupies a thread until it ends. Each kind has its own threads.
#[derive(Copy, Clone)]
pub enum LookupPool {
    Script,
    Connection,
}

impl LookupPool {
    fn environment(self) -> &'static TP_CALLBACK_ENVIRON_V3 {
        static ENVIRONMENTS: [OnceLock<TP_CALLBACK_ENVIRON_V3>; 2] = [const { OnceLock::new() }; 2];
        ENVIRONMENTS[self as usize].get_or_init(|| {
            const MAX_THREAD_COUNT: DWORD = 256;
            const LONG_FUNCTION: DWORD = 1;
            const TP_CALLBACK_PRIORITY_NORMAL: DWORD = 1;
            // The default is that of the main thread, which commits 2 MiB.
            let stack = TP_POOL_STACK_INFORMATION {
                StackReserve: 1024 * 1024,
                StackCommit: 4096,
            };
            // SAFETY: the pool is never closed.
            let pool = unsafe {
                let pool = CreateThreadpool(ptr::null());
                if pool == 0 {
                    bun_core::out_of_memory();
                }
                SetThreadpoolThreadMaximum(pool, MAX_THREAD_COUNT);
                SetThreadpoolStackInformation(pool, &stack);
                pool
            };
            TP_CALLBACK_ENVIRON_V3 {
                Version: 3,
                Pool: pool,
                unused: [0; 5],
                Flags: LONG_FUNCTION,
                CallbackPriority: TP_CALLBACK_PRIORITY_NORMAL,
                Size: size_of::<TP_CALLBACK_ENVIRON_V3>() as DWORD,
            }
        })
    }
}

const NI_MAXSERV: usize = 32;

struct Query {
    host: Option<[u16; AddrInfoList::MAX_NAME_LEN + 1]>,
    service: Option<[u16; NI_MAXSERV]>,
    hints: Option<ADDRINFOW>,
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
            hints: hints.map(|hints| ADDRINFOW {
                ai_flags: hints.ai_flags,
                ai_family: hints.ai_family,
                ai_socktype: hints.ai_socktype,
                ai_protocol: hints.ai_protocol,
                ai_addrlen: 0,
                ai_canonname: ptr::null_mut(),
                ai_addr: ptr::null_mut(),
                ai_next: ptr::null_mut(),
            }),
        })
    }

    fn resolve(&self) -> Result<AddrInfoList, c_int> {
        ws2_32::ensure_started();
        let mut list = ptr::null_mut();
        // SAFETY: each argument is null or valid for the call. The names are NUL-terminated.
        let status = unsafe {
            GetAddrInfoW(
                (self.host.as_ref()).map_or(ptr::null(), |name| name.as_ptr()),
                (self.service.as_ref()).map_or(ptr::null(), |name| name.as_ptr()),
                self.hints.as_ref().map_or(ptr::null(), ptr::from_ref),
                &raw mut list,
            )
        };
        match NonNull::new(list) {
            Some(list) if status == 0 => Ok(AddrInfoList(list)),
            _ => Err(status),
        }
    }
}

type Callback = Box<dyn FnOnce(Result<AddrInfoList, c_int>) + Send>;

struct AsyncLookup {
    query: Query,
    done: Callback,
}

impl AsyncLookup {
    fn start(self, pool: LookupPool) {
        let this = bun_core::heap::into_raw(Box::new(self));
        // SAFETY: `run` takes `this`. `done` is `Send`, and the pointers in `query` are null.
        if unsafe { TrySubmitThreadpoolCallback(Self::run, this.cast(), pool.environment()) } == 0 {
            bun_core::out_of_memory();
        }
    }

    unsafe extern "system" fn run(_: *mut c_void, this: *mut c_void) {
        if !cfg!(test) {
            bun_core::Output::Source::configure_thread_no_js();
        }
        // SAFETY: the box that `start` gave up, and a callback runs once.
        let this = unsafe { bun_core::heap::take(this.cast::<AsyncLookup>()) };
        (this.done)(this.query.resolve());
    }
}

/// The list that `GetAddrInfoW` returns.
pub struct AddrInfoList(NonNull<ADDRINFOW>);

impl AddrInfoList {
    pub const MAX_NAME_LEN: usize = 255;

    /// Calls `done` on a thread of `pool`, or before it returns. `Err` is the `EAI_*` status, or 0 for an empty list.
    pub fn lookup_async(
        pool: LookupPool,
        host: Option<&[u8]>,
        service: Option<&[u8]>,
        hints: Option<&ws2_32::addrinfo>,
        done: Callback,
    ) {
        match Query::new(host, service, hints) {
            Ok(query) => AsyncLookup { query, done }.start(pool),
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
        // SAFETY: the list is from `GetAddrInfoW`.
        unsafe { FreeAddrInfoW(self.0.as_ptr()) }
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
        AddrInfoList::lookup_async(
            LookupPool::Script,
            Some(host),
            Some(service),
            Some(&hints),
            done,
        );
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
