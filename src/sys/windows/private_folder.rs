//! What `mkdir` with mode 0700 and a look at `st_uid` and `st_mode` are on POSIX, and the folder for temporary files.

use core::ffi::{c_int, c_void};
use core::ptr::null_mut;
use std::os::windows::io::{AsRawHandle as _, IntoRawHandle as _, OwnedHandle};

use bun_windows_sys::externs as win32;
use win32::{BOOL, DWORD, HANDLE};

use super::user::profile_directory;
use crate::Tag;

type PSID = *mut c_void;

const TOKEN_USER: c_int = 1;
const TOKEN_APP_CONTAINER_SID: c_int = 31;
const OWNER_AND_DACL: DWORD = 1 | 4;
const SDDL_REVISION_1: DWORD = 1;
const CREATOR_OWNER: c_int = 3;
const LOCAL_SYSTEM: c_int = 22;
const BUILTIN_ADMINISTRATORS: c_int = 26;
const CREATOR_OWNER_RIGHTS: c_int = 71;
const ACCESS_ALLOWED_ACE: u8 = 0;
const ACCESS_ALLOWED_CALLBACK_ACE: u8 = 9;
/// `ACCESS_DENIED_ACE_TYPE` and its object, callback and callback object kinds.
const ACCESS_DENIED_ACES: [u8; 4] = [1, 6, 10, 12];

const INHERIT_ONLY_ACE: u8 = 0x8;

const FILE_ADD_FILE: DWORD = 0x0002;
const FILE_ADD_SUBDIRECTORY: DWORD = 0x0004;
const FILE_WRITE_EA: DWORD = 0x0010;
const FILE_DELETE_CHILD: DWORD = 0x0040;
const FILE_DELETE_ON_CLOSE: DWORD = 0x1000;
const WRITE_DAC: DWORD = 0x0004_0000;
const WRITE_OWNER: DWORD = 0x0008_0000;
const GENERIC_ALL: DWORD = 0x1000_0000;

/// What only trusted accounts are to have.
#[derive(Clone, Copy)]
struct Rights {
    mask: DWORD,
    /// Whether an entry counts that is only for what is made in the folder.
    counts_inherit_only: bool,
}

const ANY_RIGHT: Rights = Rights {
    mask: DWORD::MAX,
    counts_inherit_only: true,
};
/// To change a folder, what is in it or who can access it.
const RIGHTS_TO_CHANGE: Rights = Rights {
    mask: RIGHTS_TO_REPLACE_ENTRIES.mask
        | FILE_ADD_FILE
        | FILE_ADD_SUBDIRECTORY
        | FILE_WRITE_EA
        | win32::FILE_WRITE_ATTRIBUTES
        | win32::DELETE
        | win32::GENERIC_WRITE,
    counts_inherit_only: true,
};
/// To rename or remove what others have in a folder.
const RIGHTS_TO_REPLACE_ENTRIES: Rights = Rights {
    mask: FILE_DELETE_CHILD | WRITE_DAC | WRITE_OWNER | GENERIC_ALL,
    counts_inherit_only: false,
};
/// The same, or to rename or remove the folder itself.
const RIGHTS_TO_REPLACE: Rights = Rights {
    mask: RIGHTS_TO_REPLACE_ENTRIES.mask | win32::DELETE,
    counts_inherit_only: false,
};

#[repr(C)]
struct ServiceSid {
    revision: u8,
    count: u8,
    authority: [u8; 6],
    numbers: [u32; 6],
}

/// Owns the folders of Windows.
static TRUSTED_INSTALLER: ServiceSid = ServiceSid {
    revision: 1,
    count: 6,
    authority: [0, 0, 0, 0, 0, 5],
    numbers: [
        80,
        956_008_885,
        3_418_522_649,
        1_831_038_044,
        1_853_292_631,
        2_271_478_464,
    ],
};

#[repr(C)]
struct Acl {
    revision: u8,
    padding: u8,
    size: u16,
    count: u16,
}

#[repr(C)]
struct Ace {
    kind: u8,
    flags: u8,
    size: u16,
    mask: u32,
    sid: u32,
}

#[link(name = "advapi32")]
unsafe extern "system" {
    fn GetKernelObjectSecurity(
        handle: HANDLE,
        requested: DWORD,
        descriptor: *mut c_void,
        length: DWORD,
        needed: *mut DWORD,
    ) -> BOOL;
    fn GetSecurityDescriptorOwner(
        descriptor: *mut c_void,
        owner: *mut PSID,
        is_defaulted: *mut BOOL,
    ) -> BOOL;
    fn GetSecurityDescriptorDacl(
        descriptor: *mut c_void,
        is_present: *mut BOOL,
        dacl: *mut *mut c_void,
        is_defaulted: *mut BOOL,
    ) -> BOOL;
    fn GetAce(acl: *mut c_void, index: DWORD, ace: *mut *mut Ace) -> BOOL;
    fn EqualSid(a: PSID, b: PSID) -> BOOL;
    fn IsWellKnownSid(sid: PSID, kind: c_int) -> BOOL;
    fn IsTokenRestricted(token: HANDLE) -> BOOL;
    fn ConvertSidToStringSidW(sid: PSID, text: *mut *mut u16) -> BOOL;
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
        text: *const u16,
        revision: DWORD,
        descriptor: *mut *mut c_void,
        size: *mut DWORD,
    ) -> BOOL;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn LocalFree(memory: *mut c_void) -> *mut c_void;
}

/// What the system allocated with `LocalAlloc`.
struct Local<T>(*mut T);

impl<T> Drop for Local<T> {
    fn drop(&mut self) {
        // SAFETY: the system allocated it for this owner.
        unsafe { LocalFree(self.0.cast()) };
    }
}

/// What the token says of one SID: a pointer, and behind it the SID itself.
struct TokenSid(Box<[u64; 16]>);

impl TokenSid {
    fn query(token: HANDLE, class: c_int) -> Option<TokenSid> {
        let mut sid = Box::new([0u64; 16]);
        let mut length: DWORD = 0;
        // SAFETY: `token` is open; the buffer is writable for the length given.
        let is_read = unsafe {
            win32::GetTokenInformation(
                token,
                class,
                sid.as_mut_ptr().cast(),
                size_of_val(&*sid) as DWORD,
                &mut length,
            )
        };
        // The pointer is null where the token has no such SID.
        (is_read != 0 && sid[0] != 0).then_some(TokenSid(sid))
    }

    fn as_ptr(&self) -> PSID {
        self.0[0] as usize as PSID
    }

    fn to_text(&self) -> Option<String> {
        let mut text: *mut u16 = null_mut();
        // SAFETY: a valid SID and a valid out-param.
        if unsafe { ConvertSidToStringSidW(self.as_ptr(), &raw mut text) } == 0 {
            return None;
        }
        let text = Local(text);
        // SAFETY: the system wrote a NUL-terminated string.
        Some(String::from_utf16_lossy(unsafe {
            bun_core::ffi::wstr_units(text.0)
        }))
    }
}

struct User {
    sid: TokenSid,
    /// The AppContainer that the process runs in. It can only open what lets in both: the user and the container.
    container: Option<TokenSid>,
}

impl User {
    fn current() -> Option<User> {
        let token = super::process_token()?;
        Some(User {
            sid: TokenSid::query(token.as_raw_handle(), TOKEN_USER)?,
            container: TokenSid::query(token.as_raw_handle(), TOKEN_APP_CONTAINER_SID),
        })
    }

    /// # Safety
    /// `sid` points to a valid SID.
    unsafe fn trusts(&self, sid: PSID) -> bool {
        // SAFETY: both are valid SIDs: one out of the token, the other by caller contract.
        unsafe {
            // The two of an owner stand for one that is trusted itself.
            [
                CREATOR_OWNER,
                CREATOR_OWNER_RIGHTS,
                LOCAL_SYSTEM,
                BUILTIN_ADMINISTRATORS,
            ]
            .into_iter()
            .any(|kind| IsWellKnownSid(sid, kind) != 0)
                || EqualSid(sid, self.sid.as_ptr()) != 0
                || EqualSid(sid, (&raw const TRUSTED_INSTALLER).cast_mut().cast()) != 0
        }
    }

    /// # Safety
    /// `sid` points to a valid SID.
    unsafe fn may_have_access(&self, sid: PSID) -> bool {
        let is_own_container = (self.container.as_ref())
            // SAFETY: both are valid SIDs: one out of the token, the other by caller contract.
            .is_some_and(|container| unsafe { EqualSid(sid, container.as_ptr()) } != 0);
        // SAFETY: caller contract.
        is_own_container || unsafe { self.trusts(sid) }
    }

    /// Whether the file belongs to somebody trusted, and nobody else has one of `rights` to it.
    fn alone_has(&self, rights: Rights, handle: HANDLE) -> bool {
        let mut needed: DWORD = 0;
        let mut buffer = vec![0u64; 128];
        // SAFETY: the buffer is writable for the length given.
        let is_read = unsafe {
            GetKernelObjectSecurity(
                handle,
                OWNER_AND_DACL,
                buffer.as_mut_ptr().cast(),
                size_of_val(&buffer[..]) as DWORD,
                &raw mut needed,
            )
        } != 0;
        if !is_read {
            buffer.resize((needed as usize).div_ceil(8), 0);
        }
        let descriptor: *mut c_void = buffer.as_mut_ptr().cast();
        let (mut owner, mut dacl, mut is_present, mut is_defaulted): (
            PSID,
            *mut c_void,
            BOOL,
            BOOL,
        ) = (null_mut(), null_mut(), 0, 0);
        // SAFETY: `buffer` holds `needed` bytes; what the two getters hand out points into it, and it lives to the end of this function.
        let is_read = unsafe {
            (is_read
                || GetKernelObjectSecurity(
                    handle,
                    OWNER_AND_DACL,
                    descriptor,
                    needed,
                    &raw mut needed,
                ) != 0)
                && GetSecurityDescriptorOwner(descriptor, &mut owner, &mut is_defaulted) != 0
                && GetSecurityDescriptorDacl(
                    descriptor,
                    &mut is_present,
                    &mut dacl,
                    &mut is_defaulted,
                ) != 0
        };
        if !is_read || owner.is_null() || is_present == 0 || dacl.is_null() {
            return false;
        }
        // SAFETY: `owner` is the SID of a descriptor that the system handed over.
        if !unsafe { self.trusts(owner) } {
            return false;
        }
        // SAFETY: `dacl` is a valid ACL, which begins with this header.
        let count = unsafe { (*dacl.cast::<Acl>()).count };
        (0..count).all(|index| {
            let mut ace: *mut Ace = null_mut();
            // SAFETY: `dacl` is a valid ACL and `ace` a valid out-param.
            if unsafe { GetAce(dacl, index.into(), &mut ace) } == 0 {
                return false;
            }
            // SAFETY: every entry begins with its kind and its flags.
            let (kind, flags) = unsafe { ((*ace).kind, (*ace).flags) };
            if ACCESS_DENIED_ACES.contains(&kind)
                || (flags & INHERIT_ONLY_ACE != 0 && !rights.counts_inherit_only)
            {
                return true;
            }
            // SAFETY: an entry of these two kinds is a header, a mask and a SID.
            matches!(kind, ACCESS_ALLOWED_ACE | ACCESS_ALLOWED_CALLBACK_ACE)
                && unsafe {
                    (*ace).mask & rights.mask == 0
                        || self.may_have_access((&raw mut (*ace).sid).cast())
                }
        })
    }

    /// Opens the folder at `path`, which nobody else can access. `disposition` is `FILE_CREATE`, `FILE_OPEN` or `FILE_OPEN_IF`. The
    /// last one is for a parent that only trusted accounts can write to.
    fn make_private(&self, path: &[u8], disposition: u32) -> Option<Folder> {
        self.try_make_private(path, disposition).ok()?
    }

    /// `Err` if `FILE_CREATE` finds something at `path`.
    fn try_make_private(&self, path: &[u8], disposition: u32) -> Result<Option<Folder>, Taken> {
        let Some((nt_path, descriptor)) = self.describe_private(path) else {
            return Ok(None);
        };
        let options = crate::NtCreateFileOptions {
            access_mask: win32::FILE_LIST_DIRECTORY
                | win32::FILE_READ_ATTRIBUTES
                | win32::READ_CONTROL
                | win32::SYNCHRONIZE,
            disposition,
            options: win32::FILE_DIRECTORY_FILE
                | win32::FILE_OPEN_REPARSE_POINT
                | win32::FILE_SYNCHRONOUS_IO_NONALERT,
            attributes: win32::FILE_ATTRIBUTE_NORMAL,
            sharing_mode: SHARE_ALL_BUT_DELETION,
        };
        // SAFETY: `descriptor` is a valid security descriptor, which outlives the call.
        let handle = match unsafe { super::NtCreateFileAs(None, &nt_path, options, descriptor.0) } {
            Ok(handle) => handle,
            Err(win32::NTSTATUS::OBJECT_NAME_COLLISION) => return Err(Taken),
            Err(_) => return Ok(None),
        };
        let is_private =
            is_plain_folder(&handle) && self.alone_has(ANY_RIGHT, handle.as_raw_handle());
        // In a parent that others can write to, only the path that the system has for the folder is sure to lead to it.
        let path = query_path(&handle)
            .or_else(|| (disposition == win32::FILE_OPEN_IF).then(|| path.to_vec()));
        Ok(match path.filter(|_| is_private) {
            Some(path) => Some(Folder { handle, path }),
            None => {
                if disposition == win32::FILE_CREATE {
                    let _ = super::fs::reopen_and_delete(handle);
                }
                None
            }
        })
    }

    /// The path for the system, and who can access a folder that is made there.
    fn describe_private(&self, path: &[u8]) -> Option<(bun_paths::OSPath, Local<c_void>)> {
        let nt_path = crate::nt_path(path, Tag::mkdir).ok()?;
        let user = self.sid.to_text()?;
        let mut text = format!("O:{user}D:P(A;OICI;FA;;;{user})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)");
        if let Some(container) = &self.container {
            text.push_str(&format!("(A;OICI;FA;;;{})", container.to_text()?));
        }
        text.push('\0');
        let text: Vec<u16> = text.encode_utf16().collect();
        let mut descriptor: *mut c_void = null_mut();
        // SAFETY: `text` is NUL-terminated; `descriptor` is a valid out-param.
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                text.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                null_mut(),
            )
        } == 0
        {
            return None;
        }
        Some((nt_path, Local(descriptor)))
    }

    /// An empty folder in `shared`, which others can write to as well. One that no process uses anymore is used again, so that there
    /// are no more of them than processes at once.
    fn make_empty_in(&self, shared: &Folder) -> Option<Folder> {
        const NUMBERED: usize = 256;
        let prefix = format!(".bun-{}-temp-", super::user_unique_id());
        for number in 0..NUMBERED {
            let path = join(&shared.path, &format!("{prefix}{number}"));
            match self.try_make_private(&path, win32::FILE_CREATE) {
                Ok(Some(folder)) => return Some(folder),
                // Something else is wrong with this name, such as a folder there that is being deleted.
                Ok(None) => {}
                Err(Taken) => {
                    if let Some(folder) = self.take_unused(&path) {
                        return Some(folder);
                    }
                }
            }
        }
        let name = format!("{prefix}{:x}", bun_core::fast_random());
        self.make_private(&join(&shared.path, &name), win32::FILE_CREATE)
    }

    /// Empties the folder at `path` and opens it, if only this user can access it, and neither it nor anything in it is open.
    fn take_unused(&self, path: &[u8]) -> Option<Folder> {
        let nt_path = crate::nt_path(path, Tag::open).ok()?;
        let options = crate::NtCreateFileOptions {
            access_mask: win32::FILE_LIST_DIRECTORY
                | win32::FILE_READ_ATTRIBUTES
                | win32::READ_CONTROL
                | win32::DELETE
                | win32::SYNCHRONIZE,
            disposition: win32::FILE_OPEN,
            options: win32::FILE_DIRECTORY_FILE
                | win32::FILE_OPEN_REPARSE_POINT
                | win32::FILE_SYNCHRONOUS_IO_NONALERT,
            attributes: 0,
            sharing_mode: SHARE_ALL_BUT_DELETION,
        };
        // This fails if it is open already, and no other process gets it like this at the same time.
        let handle = super::NtCreateFile(None, &nt_path, options).ok()?;
        if !is_plain_folder(&handle)
            || !self.alone_has(ANY_RIGHT, handle.as_raw_handle())
            || !is_content_unused(path)
        {
            return None;
        }
        let fd = crate::Fd::from_system(handle.as_raw_handle());
        let folder = crate::Dir::borrow(&fd);
        let mut names = Vec::new();
        let mut entries = crate::iterate_dir(fd);
        while let Ok(Some(entry)) = entries.next() {
            names.push(entry.name.slice_u8().to_vec());
        }
        if !names.iter().all(|name| folder.delete_tree(name).is_ok()) {
            return None;
        }
        // The handle to hold doesn't go with this one. In between, an open file keeps others from taking the folder.
        let options = crate::NtCreateFileOptions {
            access_mask: win32::DELETE | win32::SYNCHRONIZE,
            disposition: win32::FILE_CREATE,
            options: win32::FILE_NON_DIRECTORY_FILE
                | win32::FILE_SYNCHRONOUS_IO_NONALERT
                | FILE_DELETE_ON_CLOSE,
            attributes: win32::FILE_ATTRIBUTE_NORMAL,
            sharing_mode: 0,
        };
        let name = bun_core::w!(".taken");
        let _taken = super::NtCreateFile(Some(handle.as_raw_handle()), name, options).ok()?;
        drop(handle);
        self.make_private(path, win32::FILE_OPEN)
    }

    fn alone_can_change(&self, folder: &Folder) -> bool {
        self.alone_has(RIGHTS_TO_CHANGE, folder.handle.as_raw_handle())
    }

    /// Whether only trusted accounts can rename or remove the folders that `folder` is in.
    fn alone_can_replace_parents_of(&self, folder: &Folder) -> bool {
        if !self.alone_can_unmount(&folder.path, &folder.handle) {
            return false;
        }
        let mut parent = bun_paths::dirname(&folder.path[..]);
        while let Some(path) = parent {
            parent = bun_paths::dirname(path);
            let sharing = SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE;
            let is_closed =
                Folder::open_for(win32::READ_CONTROL, sharing, path).is_some_and(|handle| {
                    // The root of a drive or a volume can't be renamed.
                    let rights = match parent.is_none() || is_root_of_volume(&handle) {
                        true => RIGHTS_TO_REPLACE_ENTRIES,
                        false => RIGHTS_TO_REPLACE,
                    };
                    self.alone_has(rights, handle.as_raw_handle())
                        && self.alone_can_unmount(path, &handle)
                });
            if !is_closed {
                return false;
            }
        }
        true
    }

    /// Whether `path` leads to `folder`, which is open, and only trusted accounts can change that: the folders that it names, and the
    /// same for each link among them. Links after `links_left` others aren't followed.
    fn alone_can_redirect(&self, path: &[u8], folder: &OwnedHandle, links_left: u32) -> bool {
        let path = bun_paths::Path::resolve(&[path]);
        let ancestors: Vec<&[u8]> = bun_paths::ancestors(&path[..]).collect();
        // From the root on, so that there is no link in front of the first one that is found. Each is looked for in the one before.
        let mut parent: Option<OwnedHandle> = None;
        for &entry in ancestors.iter().rev() {
            let opened = match &parent {
                Some(parent) => Folder::open_entry_in(parent, bun_paths::basename(entry)),
                None => Folder::open_entry(entry),
            };
            let Some(handle) = opened else {
                return false;
            };
            if is_plain_folder(&handle) {
                let rights = match bun_paths::dirname(entry) {
                    None => RIGHTS_TO_REPLACE_ENTRIES,
                    Some(_) => RIGHTS_TO_REPLACE,
                };
                if !self.alone_has(rights, handle.as_raw_handle()) {
                    return false;
                }
                parent = Some(handle);
                continue;
            }
            if !self.alone_has(RIGHTS_TO_CHANGE, handle.as_raw_handle()) {
                return false;
            }
            let sharing = SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE;
            let root = Folder::open_for(win32::READ_CONTROL, sharing, entry)
                .filter(|target| is_root_of_volume(target));
            if let Some(root) = root {
                // What is below it can be opened by this path too.
                if !self.alone_has(RIGHTS_TO_REPLACE_ENTRIES, root.as_raw_handle()) {
                    return false;
                }
                parent = Some(root);
                continue;
            }
            let mut buf = bun_paths::path_buffer_pool::get();
            let Ok(len) = crate::readlink(&bun_core::ZBox::from_bytes(entry), &mut buf[..]) else {
                return false;
            };
            let base = bun_paths::dirname(entry).unwrap_or(entry);
            let rest = bun_paths::strip_prefix(&path[..], entry).unwrap_or(b"");
            let target = bun_paths::Path::resolve(&[base, &buf[..len], rest]);
            return links_left > 0 && self.alone_can_redirect(&target, folder, links_left - 1);
        }
        parent.is_some_and(|last| is_same_file(&last, folder))
    }

    /// If `path` is a folder that a volume is mounted at, whether only trusted accounts can change that folder. `handle` is open for
    /// what `path` leads to.
    fn alone_can_unmount(&self, path: &[u8], handle: &OwnedHandle) -> bool {
        if bun_paths::dirname(path).is_none() || !is_root_of_volume(handle) {
            return true;
        }
        Folder::open_entry(path)
            .is_some_and(|mount| self.alone_has(RIGHTS_TO_CHANGE, mount.as_raw_handle()))
    }
}

/// While a folder is open this way, nobody can rename or remove it, nor rename one that it is in.
const SHARE_ALL_BUT_DELETION: DWORD = win32::FILE_SHARE_READ | win32::FILE_SHARE_WRITE;

/// There is something at a path already.
struct Taken;

struct Folder {
    handle: OwnedHandle,
    path: Vec<u8>,
}

fn join(parent: &[u8], name: &str) -> Vec<u8> {
    bun_paths::Path::from_parts(&[parent, name.as_bytes()]).to_vec()
}

/// Whether nothing below the folder at `path` is open, and no program from there runs. A file that has another name too, as the
/// `node.exe` of `bun run` has, isn't asked: it stays under that name, and looking would keep others from opening it.
fn is_content_unused(path: &[u8]) -> bool {
    let mut folders = vec![path.to_vec()];
    while let Some(folder) = folders.pop() {
        let Ok(dir) = crate::Dir::open(&folder) else {
            return false;
        };
        let mut entries = crate::iterate_dir(dir.fd());
        loop {
            let name = match entries.next() {
                Ok(Some(entry)) => entry.name.slice_u8().to_vec(),
                Ok(None) => break,
                Err(_) => return false,
            };
            let path = bun_paths::Path::from_parts(&[&folder, &name]).to_vec();
            let Ok(nt_path) = crate::nt_path(&path, Tag::unlink) else {
                return false;
            };
            let open = |access, sharing_mode| {
                let options = crate::NtCreateFileOptions {
                    access_mask: access | win32::FILE_READ_ATTRIBUTES | win32::SYNCHRONIZE,
                    disposition: win32::FILE_OPEN,
                    options: win32::FILE_OPEN_REPARSE_POINT | win32::FILE_SYNCHRONOUS_IO_NONALERT,
                    attributes: 0,
                    sharing_mode,
                };
                super::NtCreateFile(None, &nt_path, options).ok()
            };
            let has_other_name = open(0, SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE)
                .and_then(|handle| super::GetFileInformationByHandle(handle.as_raw_handle()).ok())
                .is_some_and(|found| found.nNumberOfLinks > 1);
            if has_other_name {
                continue;
            }
            // This fails if it is open already.
            let Some(handle) = open(win32::DELETE, 0) else {
                return false;
            };
            if is_plain_folder(&handle) {
                folders.push(path);
            } else if !super::fs::can_be_deleted(&handle) {
                return false;
            }
        }
    }
    true
}

/// Whether it's a folder and not a link to one.
fn is_plain_folder(handle: &OwnedHandle) -> bool {
    let kind = win32::FILE_ATTRIBUTE_DIRECTORY | win32::FILE_ATTRIBUTE_REPARSE_POINT;
    super::GetFileInformationByHandle(handle.as_raw_handle())
        .is_ok_and(|found| found.dwFileAttributes & kind == win32::FILE_ATTRIBUTE_DIRECTORY)
}

fn is_same_file(a: &OwnedHandle, b: &OwnedHandle) -> bool {
    let identify = |handle: &OwnedHandle| {
        super::GetFileInformationByHandle(handle.as_raw_handle())
            .ok()
            .map(|it| (it.dwVolumeSerialNumber, it.nFileIndexHigh, it.nFileIndexLow))
    };
    identify(a).is_some_and(|a| identify(b) == Some(a))
}

/// A volume can be mounted at a folder, and then it needs no letter.
fn is_root_of_volume(handle: &OwnedHandle) -> bool {
    let mut buf = bun_paths::w_path_buffer_pool::get();
    let in_volume = win32::GetFinalPathNameByHandleFormat {
        volume_name: win32::VolumeName::None,
    };
    super::GetFinalPathNameByHandle(handle.as_raw_handle(), in_volume, &mut buf[..])
        .is_ok_and(|path| *path == [u16::from(b'\\')])
}

/// Without links. An AppContainer isn't told it for other drives than that of Windows.
fn query_path(handle: &OwnedHandle) -> Option<Vec<u8>> {
    let mut buf = bun_paths::w_path_buffer_pool::get();
    let handle = handle.as_raw_handle();
    let path = super::GetFinalPathNameByHandle(handle, Default::default(), &mut buf[..]).ok()?;
    Some(bun_core::strings::to_utf8_alloc(path))
}

impl Folder {
    fn new(handle: OwnedHandle) -> Option<Folder> {
        if !is_plain_folder(&handle) {
            return None;
        }
        let path = query_path(&handle)?;
        Some(Folder { handle, path })
    }

    fn open_for(access: DWORD, sharing: DWORD, path: &[u8]) -> Option<OwnedHandle> {
        super::CreateFileW(
            &crate::long_path(path, Tag::open).ok()?,
            access,
            sharing,
            win32::OPEN_EXISTING,
            win32::FILE_FLAG_BACKUP_SEMANTICS,
        )
        .ok()
    }

    /// What lies at `path`, which can be a link or a folder that a volume is mounted at.
    fn open_entry(path: &[u8]) -> Option<OwnedHandle> {
        super::CreateFileW(
            &crate::long_path(path, Tag::open).ok()?,
            win32::READ_CONTROL,
            SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE,
            win32::OPEN_EXISTING,
            win32::FILE_FLAG_BACKUP_SEMANTICS | win32::FILE_OPEN_REPARSE_POINT,
        )
        .ok()
    }

    /// The same for the one called `name` in `parent`.
    fn open_entry_in(parent: &OwnedHandle, name: &[u8]) -> Option<OwnedHandle> {
        let options = crate::NtCreateFileOptions {
            access_mask: win32::READ_CONTROL | win32::FILE_READ_ATTRIBUTES | win32::SYNCHRONIZE,
            disposition: win32::FILE_OPEN,
            options: win32::FILE_OPEN_REPARSE_POINT | win32::FILE_SYNCHRONOUS_IO_NONALERT,
            attributes: 0,
            sharing_mode: SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE,
        };
        let name = bun_paths::OSPath::from(name);
        super::NtCreateFile(Some(parent.as_raw_handle()), &name[..], options).ok()
    }

    /// The folder that `path` leads to, if this user can make files and folders in it.
    fn open(path: &[u8]) -> Option<Folder> {
        let access = win32::READ_CONTROL | FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY;
        Folder::new(Folder::open_for(access, SHARE_ALL_BUT_DELETION, path)?)
    }

    /// The folder that `path` leads to, if this user can make folders in it. More isn't needed for one of its own in there.
    fn open_for_folders(path: &[u8]) -> Option<Folder> {
        Folder::new(Folder::open_for(
            FILE_ADD_SUBDIRECTORY,
            SHARE_ALL_BUT_DELETION,
            path,
        )?)
    }

    /// Whether `path` names this folder without a link. Case makes no difference, nor do short names.
    fn is_named_by(&self, path: &[u8]) -> bool {
        self.path.eq_ignore_ascii_case(path)
            || expand_short_names(path).is_some_and(|long| self.path.eq_ignore_ascii_case(&long))
    }

    /// The path, without links, of the folder that `path` leads to.
    fn find(path: &[u8]) -> Option<Vec<u8>> {
        let sharing = SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE;
        Folder::new(Folder::open_for(
            win32::FILE_READ_ATTRIBUTES,
            sharing,
            path,
        )?)
        .map(|it| it.path)
    }

    fn make_and_open(path: &[u8]) -> Option<Folder> {
        Folder::open(path).or_else(|| {
            crate::mkdir_recursive(path).ok()?;
            Folder::open(path)
        })
    }

    /// Leaves it open until the process ends. Nobody can rename or remove it until then, nor rename a folder that it is in.
    fn hold(self) -> Vec<u8> {
        let _ = self.handle.into_raw_handle();
        self.path
    }

    /// The same until the programs have ended too that this process starts, and those that they start. They can outlive it.
    fn hold_with_children(self) -> Vec<u8> {
        let _ = super::make_inheritable(self.handle.as_raw_handle());
        lock_held_with_children().push(self.handle);
        self.path
    }
}

/// What [`Folder::hold_with_children`] holds.
static HELD_WITH_CHILDREN: std::sync::Mutex<Vec<OwnedHandle>> = std::sync::Mutex::new(Vec::new());

fn lock_held_with_children() -> std::sync::MutexGuard<'static, Vec<OwnedHandle>> {
    let held = HELD_WITH_CHILDREN.lock();
    held.unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// For the list of handles that a child inherits.
pub(super) fn handles_for_children() -> Vec<HANDLE> {
    let held = lock_held_with_children();
    held.iter().map(OwnedHandle::as_raw_handle).collect()
}

/// For a child that inherits nothing.
pub(super) fn duplicate_handles_for_child(child: HANDLE) {
    for handle in handles_for_children() {
        let mut target = null_mut();
        // SAFETY: the handles are open; `target` is a valid out-param, for a handle of the child.
        unsafe {
            super::kernel32::DuplicateHandle(
                super::GetCurrentProcess(),
                handle,
                child,
                &raw mut target,
                0,
                1,
                super::DUPLICATE_SAME_ACCESS,
            )
        };
    }
}

/// Makes the folder at `path`, or finds it. Returns whether nobody else can access it. With `must_be_new` a folder
/// that is there already isn't taken. That is for a parent that other users can write to.
pub fn make_or_find(path: &[u8], must_be_new: bool) -> bool {
    static VERIFIED_FOLDERS: std::sync::Mutex<Vec<Vec<u8>>> = std::sync::Mutex::new(Vec::new());
    let Ok(mut verified_folders) = VERIFIED_FOLDERS.lock() else {
        return false;
    };
    if verified_folders.iter().any(|folder| folder == path) {
        return true;
    }
    let disposition = match must_be_new {
        true => win32::FILE_CREATE,
        false => win32::FILE_OPEN_IF,
    };
    let Some(folder) = User::current().and_then(|user| user.make_private(path, disposition)) else {
        return false;
    };
    folder.hold();
    verified_folders.push(path.to_vec());
    true
}

/// Whether no other user can make something in the folder that `file` is in, unless they can replace `file` too.
pub fn is_folder_as_closed_as(file: &[u8]) -> bool {
    let Some(user) = User::current() else {
        return false;
    };
    let alone_can_change = |path: &[u8]| {
        let sharing = SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE;
        Folder::open_for(win32::READ_CONTROL, sharing, path)
            .is_some_and(|handle| user.alone_has(RIGHTS_TO_CHANGE, handle.as_raw_handle()))
    };
    bun_paths::dirname(file).is_some_and(alone_can_change) || !alone_can_change(file)
}

/// What became of a folder for temporary files that the environment names.
pub struct TemporaryFolder {
    preferred: Vec<u8>,
    /// `preferred` without links, if it belongs to this user.
    found: Option<Vec<u8>>,
    own: std::sync::OnceLock<Option<OwnFolder>>,
}

struct OwnFolder {
    path: Vec<u8>,
    /// Whether later processes of this user find the same one.
    is_lasting: bool,
}

impl TemporaryFolder {
    /// Looks at the folder at the first call for it.
    pub fn of(preferred: &[u8]) -> &'static TemporaryFolder {
        /// For `BUN_TMPDIR`, and for the orders in which Bun and Node.js read the other variables.
        static FOLDERS: [std::sync::OnceLock<TemporaryFolder>; 3] =
            [const { std::sync::OnceLock::new() }; 3];
        let mut folders = FOLDERS.iter().map(|folder| {
            folder.get_or_init(|| TemporaryFolder {
                preferred: preferred.to_vec(),
                found: find_preferred_folder(preferred),
                own: std::sync::OnceLock::new(),
            })
        });
        folders
            .find(|folder| folder.preferred == preferred)
            .expect("the variables stay the same")
    }

    /// The folder that the environment names, if no other user can put anything in it.
    pub fn preferred(&self) -> Option<&[u8]> {
        self.found.as_deref()
    }

    /// The one that Windows has for this user, whatever the environment says.
    fn own(&self) -> Option<&OwnFolder> {
        self.own
            .get_or_init(|| find_or_make_own_folder(&self.preferred))
            .as_ref()
    }

    /// `preferred()`, or else the user's own.
    fn of_user(&self) -> Option<&[u8]> {
        self.preferred()
            .or_else(|| self.own().map(|own| &own.path[..]))
    }

    /// `path()`, if no other user can put anything in it and later processes of this user find it again.
    pub fn lasting_path(&self) -> Option<&[u8]> {
        self.preferred().or_else(|| {
            let own = self.own().filter(|own| own.is_lasting)?;
            Some(&own.path[..])
        })
    }

    /// Whether no other user can put anything in `path()`.
    pub fn belongs_to_user(&self) -> bool {
        self.of_user().is_some()
    }

    pub fn path(&self) -> &[u8] {
        self.of_user().unwrap_or(&self.preferred)
    }
}

/// As many as Windows follows.
const MAX_LINKS: u32 = 63;

/// The folder that `preferred` names in the environment, if no other user can write to it or replace it, or a link that leads to
/// it. One that is missing is made, if that holds for the folder that it is to be in. A name that isn't fully qualified depends on
/// where Bun was started.
fn find_preferred_folder(preferred: &[u8]) -> Option<Vec<u8>> {
    let user = User::current()?;
    if !bun_paths::is_fully_qualified(preferred) {
        return None;
    }
    let open = |path: &[u8]| {
        Folder::open(path).filter(|folder| {
            user.alone_can_change(folder)
                && user.alone_can_replace_parents_of(folder)
                && (folder.is_named_by(path)
                    || user.alone_can_redirect(path, &folder.handle, MAX_LINKS))
        })
    };
    let folder = open(preferred).or_else(|| {
        let preferred = bun_paths::without_trailing_sep(preferred);
        open(bun_paths::dirname(preferred)?)?;
        // Another process may be making it too.
        let _ = crate::mkdir(&bun_core::ZBox::from_bytes(preferred), 0o700);
        open(preferred)
    })?;
    // Only a link makes a difference. The spelling stays.
    Some(match folder.is_named_by(preferred) {
        true => preferred.to_vec(),
        false => folder.path,
    })
}

fn find_or_make_own_folder(preferred: &[u8]) -> Option<OwnFolder> {
    let user = User::current()?;
    let own = match &user.container {
        Some(_) => find_folder_of_container(&user),
        // Such a process can open few folders.
        None if is_token_restricted() => return None,
        None => find_own_folder(&user),
    };
    if let Some(path) = own {
        return Some(OwnFolder {
            path,
            is_lasting: true,
        });
    }
    // An account without a profile.
    let shared = find_parent_for_own_folder(&user, preferred)?;
    Some(OwnFolder {
        path: user.make_empty_in(&shared)?.hold_with_children(),
        is_lasting: false,
    })
}

/// `preferred`, or the folder that every account of this Windows can make folders in.
fn find_parent_for_own_folder(user: &User, preferred: &[u8]) -> Option<Folder> {
    if bun_paths::is_fully_qualified(preferred)
        && let Some(folder) = Folder::open_for_folders(preferred)
        && (folder.is_named_by(preferred)
            || user.alone_can_redirect(preferred, &folder.handle, MAX_LINKS))
    {
        return Some(folder);
    }
    let windows =
        bun_core::strings::to_utf8_alloc(&super::getenv_w(bun_core::wstr!("SystemRoot"))?);
    Folder::open_for_folders(&join(&windows, "Temp"))
}

/// Windows makes it along with the container, and sets `TEMP` to it: `AppData\Local\Packages\<container>\AC\Temp` in the profile.
fn find_folder_of_container(user: &User) -> Option<Vec<u8>> {
    let temp = bun_core::strings::to_utf8_alloc(&super::getenv_w(bun_core::wstr!("TEMP"))?);
    let access = win32::READ_CONTROL | FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY;
    let handle = Folder::open_for(access, SHARE_ALL_BUT_DELETION, &temp)?;
    if !is_plain_folder(&handle) || !user.alone_has(RIGHTS_TO_CHANGE, handle.as_raw_handle()) {
        return None;
    }
    let profile = bun_core::strings::to_utf8_alloc(&profile_directory().ok()?);
    let packages = join(&profile, r"AppData\Local\Packages");
    let is_of_container = |path: &Vec<u8>| {
        bun_paths::is_parent_or_equal(&packages, path) == bun_paths::ParentEqual::Parent
            && matches!(
                bun_paths::components(&path[packages.len()..]).collect::<Vec<_>>()[..],
                [name, b"AC", b"Temp"] if name != b".."
            )
    };
    // `TEMP` can have short names in it or lead through a link.
    let without_links = query_path(&handle);
    [Some(temp), without_links]
        .into_iter()
        .flatten()
        .find(is_of_container)
}

fn find_own_folder(user: &User) -> Option<Vec<u8>> {
    // SAFETY: the SID of a token is valid.
    let is_system = unsafe { IsWellKnownSid(user.sid.as_ptr(), LOCAL_SYSTEM) } != 0;
    if is_system
        && let Some(folder) = query_folder_of_system()
        && let Some(folder) = Folder::open(&folder)
        && user.alone_can_change(&folder)
        && user.alone_can_replace_parents_of(&folder)
    {
        return Some(folder.path);
    }
    // Who else can write to the profile isn't asked: an administrator can have let others in, and it is the account's all the same.
    let profile = bun_core::strings::to_utf8_alloc(&profile_directory().ok()?);
    let local = join(&Folder::find(&profile)?, r"AppData\Local");
    let local = Folder::find(&local).or_else(|| Folder::make_and_open(&local).map(|it| it.path))?;
    Folder::make_and_open(&join(&local, "Temp"))
        .filter(|folder| user.alone_can_change(folder))
        .or_else(|| user.make_private(&join(&local, "bun-temp"), win32::FILE_OPEN_IF))
        .map(|folder| folder.path)
}

/// `GetTempPath2W` has a folder of its own for the system account. For others it would follow the environment. Older versions of
/// Windows lack it.
fn query_folder_of_system() -> Option<Vec<u8>> {
    type GetTempPath2W = extern "system" fn(DWORD, *mut u16) -> DWORD;
    // SAFETY: the signature matches `fileapi.h`.
    let get_folder: GetTempPath2W =
        unsafe { super::find_export(bun_core::wstr!("kernel32.dll"), c"GetTempPath2W") }?;
    let mut buf = bun_paths::w_path_buffer_pool::get();
    let len = get_folder(buf.len() as DWORD, buf.as_mut_ptr()) as usize;
    let path = buf.get(..len).filter(|path| !path.is_empty())?;
    Some(bun_core::strings::to_utf8_alloc(path))
}

/// `C:\Program Files` for `C:\PROGRA~1`.
fn expand_short_names(path: &[u8]) -> Option<Vec<u8>> {
    let long = super::get_long_path_name(&crate::long_path(path, Tag::open).ok()?).ok()?;
    let long = long.strip_prefix(bun_core::w!("\\\\?\\")).unwrap_or(&long);
    Some(bun_core::strings::to_utf8_alloc(long))
}

fn is_token_restricted() -> bool {
    // SAFETY: the token is open.
    super::process_token()
        .is_some_and(|token| unsafe { IsTokenRestricted(token.as_raw_handle()) != 0 })
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use super::super::process::{
        self, Command, Console, Descriptor, InheritedHandles, Invocation, Options, StreamDirection,
    };
    use super::super::{PipeDirection, PipeMode, create_pipe_pair};
    use super::*;

    fn create_parent(name: &str) -> (PathBuf, Folder) {
        // On the drive of this program, so that a hard link can lead to it.
        let program = std::env::current_exe().unwrap();
        let parent = program.with_file_name(format!("{name}-{}", std::process::id()));
        std::fs::create_dir(&parent).unwrap();
        let folder = Folder::open(parent.to_str().unwrap().as_bytes()).unwrap();
        (parent, folder)
    }

    fn path_of(folder: &Folder) -> PathBuf {
        PathBuf::from(str::from_utf8(&folder.path).unwrap())
    }

    /// Says once what it waits for. What `eprintln!` prints is held back until the test ends, which it doesn't if this waits forever.
    fn wait_until(event: &str, is_over: impl Fn() -> bool) {
        let start = std::time::Instant::now();
        let mut has_said = false;
        while !is_over() {
            if !has_said && start.elapsed().as_secs() >= 10 {
                has_said = true;
                let text = format!("still waiting for {event}\n");
                let _ = crate::File::borrow(&crate::Fd::stderr()).write_all(text.as_bytes());
            }
            std::thread::yield_now();
        }
    }

    #[test]
    fn a_folder_that_no_process_uses_is_used_again() {
        let (parent, shared) = create_parent("numbered-folders");
        let user = User::current().unwrap();
        let make = || user.make_empty_in(&shared).unwrap();
        let is_empty = |path: &Path| std::fs::read_dir(path).unwrap().next().is_none();

        let first = make();
        let path = path_of(&first);
        std::fs::write(path.join("a"), "a").unwrap();
        std::fs::create_dir(path.join("b")).unwrap();
        std::fs::write(path.join("b").join("c"), "c").unwrap();
        std::fs::hard_link(std::env::current_exe().unwrap(), path.join("node.exe")).unwrap();
        let second = make();
        assert_ne!(path_of(&second), path);
        assert!(path.join("b").join("c").exists());

        let same = Folder::open_entry(&first.path).unwrap();
        drop(first);
        let third = make();
        assert_eq!(path_of(&third), path);
        assert!(is_same_file(&third.handle, &same));
        assert!(is_empty(&path));
        drop(same);

        // It stays, with all that is in it, while a file is open or a program from there runs.
        std::fs::write(path.join("a"), "a").unwrap();
        std::fs::write(path.join("z"), "z").unwrap();
        let open = std::fs::File::open(path.join("z")).unwrap();
        drop(third);
        assert_ne!(path_of(&make()), path);
        assert!(path.join("a").exists());
        drop(open);
        let tool = path.join("tool.exe");
        let system = std::env::var_os("SystemRoot").unwrap();
        std::fs::copy(Path::new(&system).join("System32").join("cmd.exe"), &tool).unwrap();
        let mut program = std::process::Command::new(&tool)
            .args(["/d", "/q", "/k", "echo ready"])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let mut output = [0; 5];
        std::io::Read::read_exact(program.stdout.as_mut().unwrap(), &mut output).unwrap();
        assert_ne!(path_of(&make()), path);
        assert!(path.join("a").exists() && path.join("z").exists());
        program.wait().unwrap();
        wait_until("tool.exe to end and let go of its folder", || {
            path_of(&make()) == path
        });
        assert!(is_empty(&path));

        // A folder that others can access stays.
        std::fs::write(path.join("a"), "a").unwrap();
        let is_shared = std::process::Command::new("icacls")
            .args([
                path.as_os_str(),
                "/grant".as_ref(),
                "*S-1-1-0:(OI)(CI)F".as_ref(),
            ])
            .output()
            .unwrap();
        assert!(is_shared.status.success());
        assert_ne!(path_of(&make()), path);
        assert!(path.join("a").exists());

        // So does a link.
        std::fs::remove_dir_all(&path).unwrap();
        let target = parent.join("target");
        std::fs::create_dir(&target).unwrap();
        std::fs::write(target.join("a"), "a").unwrap();
        let [target_name, link] =
            [&target, &path].map(|it| bun_core::ZBox::from_bytes(it.to_str().unwrap().as_bytes()));
        super::super::create_junction(&target_name, &link).unwrap();
        assert_ne!(path_of(&make()), path);
        assert!(path.symlink_metadata().unwrap().is_symlink());
        assert!(target.join("a").exists());

        drop((second, shared));
        std::fs::remove_dir(&path).unwrap();
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[test]
    fn a_folder_that_is_being_deleted_is_passed_over() {
        use std::os::windows::fs::OpenOptionsExt as _;
        const FILE_FLAG_DELETE_ON_CLOSE: DWORD = 0x0400_0000;

        let (parent, shared) = create_parent("folder-being-deleted");
        let make = || User::current().unwrap().make_empty_in(&shared).unwrap();
        let path = path_of(&make());
        // The folder is deleted once both are closed. Until then nothing can have its name.
        let open = |flags| {
            std::fs::OpenOptions::new()
                .access_mode(win32::DELETE)
                .custom_flags(win32::FILE_FLAG_BACKUP_SEMANTICS | flags)
                .open(&path)
                .unwrap()
        };
        let last = open(0);
        drop(open(FILE_FLAG_DELETE_ON_CLOSE));
        let user = User::current().unwrap();
        let again = user.try_make_private(path.to_str().unwrap().as_bytes(), win32::FILE_CREATE);
        assert!(matches!(again, Ok(None)));
        let next = make();
        assert_ne!(path_of(&next), path);
        drop(last);

        drop((next, shared));
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[test]
    fn a_program_can_be_opened_while_folders_with_links_to_it_are_replaced() {
        use std::os::windows::fs::OpenOptionsExt as _;

        let (parent, shared) = create_parent("folders-with-links");
        let program = std::env::current_exe().unwrap();
        let make = || {
            let folder = User::current().unwrap().make_empty_in(&shared).unwrap();
            std::fs::hard_link(&program, path_of(&folder).join("node.exe")).unwrap();
            folder
        };
        // As Windows opens a program that it starts.
        let open_program = || {
            std::fs::OpenOptions::new()
                .read(true)
                .share_mode(win32::FILE_SHARE_READ | win32::FILE_SHARE_DELETE)
                .open(&program)
        };

        let path = path_of(&make());
        let open = open_program().unwrap();
        assert_eq!(path_of(&make()), path);
        drop(open);

        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| (0..200).for_each(|_| drop(make())));
                scope.spawn(|| (0..2000).for_each(|_| drop(open_program().unwrap())));
            }
        });

        drop(shared);
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[test]
    fn a_link_in_the_name_of_the_preferred_folder() {
        let user = User::current().unwrap();
        let own = String::from_utf8(find_own_folder(&user).unwrap()).unwrap();
        let parent = Path::new(&own).join(format!("preferred-folders-{}", std::process::id()));
        std::fs::create_dir(&parent).unwrap();
        let closed = Folder::open(parent.to_str().unwrap().as_bytes()).unwrap();
        assert!(user.alone_can_change(&closed) && user.alone_can_replace_parents_of(&closed));
        drop(closed);

        let make = |name: &str| {
            let path = parent.join(name);
            std::fs::create_dir(&path).unwrap();
            path
        };
        let link = |target: &Path, name: PathBuf| {
            let [target, link] = [target, &name]
                .map(|it| bun_core::ZBox::from_bytes(it.to_str().unwrap().as_bytes()));
            super::super::create_junction(&target, &link).unwrap();
            name
        };
        let find = |path: &Path| {
            find_preferred_folder(path.to_str().unwrap().as_bytes())
                .map(|it| PathBuf::from(String::from_utf8(it).unwrap()))
        };
        let target = make("target");

        assert_eq!(find(&target), Some(target.clone()));
        let own_link = link(&target, parent.join("link"));
        assert_eq!(find(&own_link), Some(target.clone()));
        assert_eq!(
            find(&link(&own_link, parent.join("link-to-link"))),
            Some(target.clone())
        );

        // A missing folder is made where the link leads.
        assert_eq!(
            find(&own_link.join("missing")),
            Some(target.join("missing"))
        );

        // It has to lead to the folder that is open.
        let opened = Folder::open(target.to_str().unwrap().as_bytes()).unwrap();
        let leads_to_opened = |path: &Path| {
            let path = path.to_str().unwrap().as_bytes();
            user.alone_can_redirect(path, &opened.handle, MAX_LINKS)
        };
        assert!(leads_to_opened(&target) && leads_to_opened(&own_link));
        assert!(!leads_to_opened(&target.join("missing")));
        assert!(!leads_to_opened(&make("other")));
        assert!(!leads_to_opened(&link(
            &parent.join("other"),
            parent.join("link-to-other")
        )));
        drop(opened);

        let loops = parent.join("loop");
        link(&loops, loops.clone());
        assert_eq!(find(&loops), None);

        for name in ["link", "link-to-link", "link-to-other", "loop"] {
            std::fs::remove_dir(parent.join(name)).unwrap();
        }
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[test]
    fn a_folder_stays_while_a_program_runs_that_a_child_has_started() {
        let (parent, shared) = create_parent("folders-of-children");
        let user = User::current().unwrap();
        let make = || user.make_empty_in(&shared).unwrap();
        let folder = make();
        let path = path_of(&folder);
        folder.hold_with_children();

        let mode = PipeMode::Synchronous;
        let stdin = create_pipe_pair(mode, mode, PipeDirection::Outbound).unwrap();
        let stdout = create_pipe_pair(mode, mode, PipeDirection::Inbound).unwrap();
        let encode = |text: &str| text.encode_utf16().collect::<Vec<u16>>();
        // The second one says that it runs, and then waits for the end of its input.
        let arguments = "cmd.exe /d /c cmd.exe /d /q /k echo ready".split(' ');
        let command = Command::resolve(Invocation {
            file: encode("cmd.exe"),
            arguments: arguments.map(encode).collect(),
            has_verbatim_arguments: false,
            environment: std::env::vars()
                .map(|(name, value)| encode(&format!("{name}={value}")))
                .collect(),
            cwd: None,
        });
        let options = Options {
            descriptors: &[
                Some(Descriptor::from_pipe(stdin.theirs).unwrap()),
                Some(Descriptor::from_pipe(stdout.theirs).unwrap()),
                Some(Descriptor::open_null_device(StreamDirection::Output).unwrap()),
            ],
            files_to_empty: &[],
            inherited_handles: InheritedHandles::Explicit(None),
            console: Console::Hidden,
            hide_window: true,
            is_detached: false,
            job: None,
        };
        let child = process::spawn(command.unwrap(), &options).unwrap();
        let mut output = [0; 5];
        let stdout = crate::File::from(stdout.ours);
        stdout.read_all(&mut output).unwrap();
        assert_eq!(&output, b"ready");

        // As if this process had ended.
        lock_held_with_children().clear();
        process::kill(child.handle.as_raw_handle(), 9).unwrap();
        assert_ne!(path_of(&make()), path);
        assert!(path.exists());

        drop(stdin.ours);
        wait_until("the second cmd.exe to end and let go of the folder", || {
            path_of(&make()) == path
        });
        drop((shared, stdout));
        std::fs::remove_dir_all(&parent).unwrap();
    }
}
