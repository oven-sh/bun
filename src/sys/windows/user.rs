//! The user account of the current process.

use core::ptr;

use bun_core::WStr;
use bun_windows_sys::HRESULT;

use super::crash_dump::CoTaskMemFree;
use super::{BOOL, DWORD, HANDLE, Win32Error, Win32ErrorExt as _, check, getenv_w_allow_empty};
use crate::E;
use crate::windows_format::wtf16;

#[link(name = "userenv")]
unsafe extern "system" {
    fn GetUserProfileDirectoryW(
        hToken: HANDLE,
        lpProfileDir: *mut u16,
        lpcchSize: *mut DWORD,
    ) -> BOOL;
    fn GetAppContainerFolderPath(sid: *const u16, path: *mut *mut u16) -> HRESULT;
}

/// The pseudo-handle that `GetCurrentProcessToken()` returns.
const CURRENT_PROCESS_TOKEN: HANDLE = ptr::without_provenance_mut(-4_isize as usize);

const MIN_HOME_WTF8_LEN: usize = "C:\\".len();

pub(super) fn profile_directory() -> Result<Vec<u16>, Win32Error> {
    let mut buf = bun_paths::w_path_buffer_pool::get();
    let mut len = buf.len() as DWORD;
    buf[0] = 0;
    // SAFETY: `buf` is writable for `len` code units.
    check(unsafe {
        GetUserProfileDirectoryW(CURRENT_PROCESS_TOKEN, buf.as_mut_ptr(), &raw mut len)
    })?;
    Ok(buf.iter().copied().take_while(|&unit| unit != 0).collect())
}

/// `sid` is the text of that of the container.
pub(super) fn app_container_directory(sid: &WStr) -> Option<Vec<u16>> {
    let mut path = ptr::null_mut();
    // SAFETY: `sid` is NUL-terminated. `path` is so too on success, and is to be freed in either case.
    unsafe {
        let result = GetAppContainerFolderPath(sid.as_ptr(), &raw mut path);
        let folder = (result == 0).then(|| bun_core::ffi::wstr_units(path).to_vec());
        CoTaskMemFree(path.cast());
        folder
    }
}

/// The current value of `USERPROFILE`, or the profile directory if it is not set.
pub fn home_directory() -> Result<Vec<u16>, E> {
    let Some(home) = getenv_w_allow_empty(bun_core::wstr!("USERPROFILE")) else {
        return profile_directory().map_err(Win32Error::to_node_errno);
    };
    if wtf16::decoded_len(home.iter().copied().take(MIN_HOME_WTF8_LEN)) < MIN_HOME_WTF8_LEN {
        return Err(E::ENOENT);
    }
    Ok(home)
}
