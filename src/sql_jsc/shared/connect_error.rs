//! The cause of an `ERR_*_CONNECTION_REFUSED`. `withAddress` in `pool.ts` writes the sentence around it.

use bun_sys::SystemErrno;
use bun_uws as uws;

/// Reads `errno`, so it comes right after the `connect` that failed.
pub(crate) fn of_call() -> String {
    match bun_sys::last_error() {
        SystemErrno::SUCCESS => SystemErrno::EUNKNOWN.to_string(),
        errno => errno.to_string(),
    }
}

pub(crate) fn of_event<const SSL: bool>(socket: uws::NewSocketHandler<SSL>, code: i32) -> String {
    let Some(lookup) = bun_dns::getaddrinfo_error(socket.dns_error()) else {
        let errno = uws::SocketGroup::errno(code);
        return errno.unwrap_or(SystemErrno::EUNKNOWN).to_string();
    };
    let code = lookup.code();
    format!("getaddrinfo {}", code.strip_prefix("DNS_").unwrap_or(code))
}
