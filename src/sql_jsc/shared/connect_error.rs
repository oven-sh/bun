//! The message of `ERR_*_CONNECTION_REFUSED`. `withAddress` in `pool.ts` adds the address.

use bun_sys::SystemErrno;
use bun_uws as uws;

/// Reads `errno`, so it comes right after the `connect` that failed.
pub(crate) fn of_call() -> String {
    with_errno(bun_sys::last_error())
}

pub(crate) fn of_event<const SSL: bool>(socket: uws::NewSocketHandler<SSL>, code: i32) -> String {
    let Some(lookup) = bun_dns::getaddrinfo_error(socket.dns_error()) else {
        return with_errno(uws::SocketGroup::errno(code).unwrap_or(SystemErrno::SUCCESS));
    };
    let code = lookup.code();
    let code = code.strip_prefix("DNS_").unwrap_or(code);
    format!("Failed to connect: getaddrinfo {code}")
}

fn with_errno(errno: SystemErrno) -> String {
    match errno {
        SystemErrno::SUCCESS => "Failed to connect".into(),
        errno => format!("Failed to connect: {errno}"),
    }
}
