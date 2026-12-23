//! `ERR_*_CONNECTION_REFUSED`

use core::fmt;

use bstr::BStr;
use bun_jsc::system_error::dns_code;
use bun_jsc::{JSGlobalObject, JSValue, JsResult, StringJsc as _, SysErrorJsc as _, SystemError};
use bun_sys::SystemErrno;
use bun_uws as uws;

use crate::jsc::{SQLErrorClass, create_sql_error};

#[derive(Clone, Copy)]
pub(crate) enum ConnectError {
    Lookup(bun_dns_client::Error),
    Connect(SystemErrno),
}

impl ConnectError {
    /// Reads `errno`, so it comes right after the `connect` that failed.
    pub(crate) fn of_call() -> Self {
        Self::Connect(match bun_sys::last_error() {
            SystemErrno::SUCCESS => SystemErrno::EUNKNOWN,
            errno => errno,
        })
    }

    pub(crate) fn of_event<const SSL: bool>(socket: uws::NewSocketHandler<SSL>, code: i32) -> Self {
        match bun_dns::getaddrinfo_error(socket.dns_error()) {
            Some(error) => Self::Lookup(error),
            None => Self::Connect(uws::SocketGroup::errno(code).unwrap_or(SystemErrno::EUNKNOWN)),
        }
    }

    /// `shown_address` has no credentials, which the hostname can have.
    pub(crate) fn to_js(
        self,
        global: &JSGlobalObject,
        class: SQLErrorClass,
        shown_address: &[u8],
    ) -> JsResult<JSValue> {
        unsafe extern "C" {
            fn Bun__SQLError__putCause(global: &JSGlobalObject, error: JSValue, cause: JSValue);
        }
        let message = format!("Failed to connect to {}: {self}", BStr::new(shown_address));
        let error = create_sql_error(global, class, message.as_bytes())?;
        let code = bun_core::String::static_(match class {
            SQLErrorClass::Postgres => "ERR_POSTGRES_CONNECTION_REFUSED",
            SQLErrorClass::MySQL => "ERR_MYSQL_CONNECTION_REFUSED",
        });
        error.put(global, b"code", code.to_js(global)?);
        let cause = match self {
            Self::Lookup(error) => {
                SystemError::of_dns(error, b"getaddrinfo", None).to_error_instance(global)
            }
            Self::Connect(errno) => bun_sys::Error::new(errno, bun_sys::Tag::connect).to_js(global),
        };
        // SAFETY: both are `ErrorInstance`s.
        unsafe { Bun__SQLError__putCause(global, error, cause) };
        Ok(error)
    }
}

impl fmt::Display for ConnectError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            Self::Lookup(error) => write!(f, "getaddrinfo {}", dns_code(error)),
            Self::Connect(errno) => errno.fmt(f),
        }
    }
}
