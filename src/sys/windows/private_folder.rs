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

/// To make a folder in a folder.
const RIGHT_TO_ADD_FOLDERS: Rights = Rights {
    mask: FILE_ADD_SUBDIRECTORY | win32::GENERIC_WRITE | GENERIC_ALL,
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

/// The owner and the access list of a file.
struct Security {
    /// What the other two point into.
    _descriptor: Vec<u64>,
    owner: PSID,
    dacl: *mut c_void,
}

impl Security {
    fn read(handle: HANDLE) -> Option<Security> {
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
        // SAFETY: `buffer` holds `needed` bytes; what the two getters hand out points into it, and it lives as long as the result.
        let is_read = unsafe {
            (is_read
                || GetKernelObjectSecurity(
                    handle,
                    OWNER_AND_DACL,
                    descriptor,
                    needed,
                    &raw mut needed,
                ) != 0)
                && GetSecurityDescriptorOwner(descriptor, &raw mut owner, &raw mut is_defaulted)
                    != 0
                && GetSecurityDescriptorDacl(
                    descriptor,
                    &raw mut is_present,
                    &raw mut dacl,
                    &raw mut is_defaulted,
                ) != 0
        };
        (is_read && !owner.is_null() && is_present != 0 && !dacl.is_null()).then_some(Security {
            _descriptor: buffer,
            owner,
            dacl,
        })
    }

    /// `None` for one that can't be read.
    fn entries(&self) -> impl Iterator<Item = Option<*mut Ace>> {
        // SAFETY: `dacl` is a valid ACL, which begins with this header.
        let count = unsafe { (*self.dacl.cast::<Acl>()).count };
        (0..count).map(|index| {
            let mut ace: *mut Ace = null_mut();
            // SAFETY: `dacl` is a valid ACL and `ace` a valid out-param.
            let is_found = unsafe { GetAce(self.dacl, index.into(), &raw mut ace) } != 0;
            is_found.then_some(ace)
        })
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
        let Some(security) = Security::read(handle) else {
            return false;
        };
        // SAFETY: `owner` is the SID of a descriptor that the system handed over.
        if !unsafe { self.trusts(security.owner) } {
            return false;
        }
        security.entries().all(|ace| {
            let Some(ace) = ace else {
                return false;
            };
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

    /// Whether the folder at `path` is known to be where it is: others can't add one to the folder that it is in, or it belongs to
    /// this user or to Windows, or profiles are in it.
    fn is_in_place(&self, path: &[u8], folder: HANDLE, parent: HANDLE) -> bool {
        self.alone_has(RIGHT_TO_ADD_FOLDERS, parent)
            || self.is_owned_by_user_or_windows(folder)
            || super::getenv_w(bun_core::wstr!("USERPROFILE")).is_some_and(|profile| {
                let profile = bun_core::strings::to_utf8_alloc(&profile);
                bun_paths::dirname(&profile[..]).is_some_and(|it| it.eq_ignore_ascii_case(path))
            })
    }

    fn is_owned_by_user_or_windows(&self, handle: HANDLE) -> bool {
        Security::read(handle).is_some_and(|security| {
            let windows = (&raw const TRUSTED_INSTALLER).cast_mut().cast();
            [self.sid.as_ptr(), windows]
                .into_iter()
                // SAFETY: all are valid SIDs.
                .any(|sid| unsafe { EqualSid(security.owner, sid) } != 0)
        })
    }

    /// Whether the access list lets this user add files to the folder. A process in a sandbox may not do it all the same.
    fn may_add_files(&self, folder: &Folder) -> bool {
        Security::read(folder.handle.as_raw_handle()).is_some_and(|security| {
            // SAFETY: all are valid SIDs.
            let is_owner = unsafe { EqualSid(security.owner, self.sid.as_ptr()) } != 0;
            security.entries().flatten().any(|ace| {
                // SAFETY: every entry begins with its kind and its flags; one of this kind is a header, a mask and a SID.
                unsafe {
                    let sid = (&raw mut (*ace).sid).cast();
                    (*ace).kind == ACCESS_ALLOWED_ACE
                        && (*ace).flags & INHERIT_ONLY_ACE == 0
                        && (*ace).mask & (FILE_ADD_FILE | win32::GENERIC_WRITE | GENERIC_ALL) != 0
                        && (EqualSid(sid, self.sid.as_ptr()) != 0
                            || (is_owner && IsWellKnownSid(sid, CREATOR_OWNER_RIGHTS) != 0))
                }
            })
        })
    }

    /// The folder that `path` leads to, if no other user can write to it or replace it, or a link that leads to it.
    fn open_closed(&self, path: &[u8], open: fn(&[u8]) -> Option<Folder>) -> Option<Folder> {
        open(path).filter(|folder| {
            self.alone_can_change(folder)
                && self.alone_can_replace_parents_of(folder)
                && (folder.is_named_by(path) || self.alone_can_redirect(path, MAX_LINKS))
        })
    }

    /// Opens the folder at `path`, which nobody else can access. `disposition` is `FILE_CREATE`, `FILE_OPEN_IF` or
    /// `FILE_OPEN`. The latter two are for a parent that only trusted accounts can write to.
    fn make_private(&self, path: &[u8], disposition: u32) -> Option<Folder> {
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
        let descriptor = Local(descriptor);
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
        let handle =
            unsafe { super::NtCreateFileAs(None, &nt_path, options, descriptor.0) }.ok()?;
        let is_private =
            is_plain_folder(&handle) && self.alone_has(ANY_RIGHT, handle.as_raw_handle());
        let is_always_new = disposition == win32::FILE_CREATE;
        // In a parent that others can write to, only the path that the system has for the folder is sure to lead to it.
        let path = query_path(&handle).or_else(|| (!is_always_new).then(|| path.to_vec()));
        match path.filter(|_| is_private) {
            Some(path) => Some(Folder { handle, path }),
            None => {
                if is_always_new {
                    let _ = super::fs::reopen_and_delete(handle);
                }
                None
            }
        }
    }

    /// Makes a new folder in `shared`, which others can write to as well. It takes the place of one that no process uses anymore,
    /// so that there are no more of them than processes at once.
    fn make_new_in(&self, shared: &Folder) -> Option<Folder> {
        const NUMBERED: usize = 256;
        let prefix = format!(".bun-{}-temp-", super::user_unique_id());
        for number in 0..NUMBERED {
            let path = join(&shared.path, &format!("{prefix}{number}"));
            let make = || self.make_private(&path, win32::FILE_CREATE);
            let folder = make().or_else(|| self.remove_unused(&path).then(make)?);
            if folder.is_some() {
                return folder;
            }
        }
        let name = format!("{prefix}{:x}", bun_core::fast_random());
        self.make_private(&join(&shared.path, &name), win32::FILE_CREATE)
    }

    /// Removes the folder at `path` if only this user can access it, and neither it nor anything in it is open.
    fn remove_unused(&self, path: &[u8]) -> bool {
        let Ok(nt_path) = crate::nt_path(path, Tag::rmdir) else {
            return false;
        };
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
        let Ok(handle) = super::NtCreateFile(None, &nt_path, options) else {
            return false;
        };
        if !is_plain_folder(&handle) || !self.alone_has(ANY_RIGHT, handle.as_raw_handle()) {
            return false;
        }
        if !is_content_unused(path) {
            return false;
        }
        let fd = crate::Fd::from_system(handle.as_raw_handle());
        let folder = crate::Dir::borrow(&fd);
        let mut names = Vec::new();
        let mut entries = crate::iterate_dir(fd);
        while let Ok(Some(entry)) = entries.next() {
            names.push(entry.name.slice_u8().to_vec());
        }
        names.iter().all(|name| folder.delete_tree(name).is_ok())
            && super::fs::delete_by_handle(&handle).is_ok()
    }

    fn alone_can_change(&self, folder: &Folder) -> bool {
        self.alone_has(RIGHTS_TO_CHANGE, folder.handle.as_raw_handle())
    }

    /// Whether only trusted accounts can rename or remove the folders that `folder` is in, and each is known to be in its place.
    fn alone_can_replace_parents_of(&self, folder: &Folder) -> bool {
        if !self.alone_can_unmount(&folder.path, &folder.handle) {
            return false;
        }
        let sharing = SHARE_ALL_BUT_DELETION | win32::FILE_SHARE_DELETE;
        let mut inner: Option<(&[u8], OwnedHandle)> = None;
        for path in bun_paths::ancestors(&folder.path[..]).skip(1) {
            let Some(handle) = Folder::open_for(win32::READ_CONTROL, sharing, path) else {
                return false;
            };
            // The root of a drive or a volume can't be renamed.
            let rights = match bun_paths::dirname(path).is_none() || is_root_of_volume(&handle) {
                true => RIGHTS_TO_REPLACE_ENTRIES,
                false => RIGHTS_TO_REPLACE,
            };
            let (inner_path, inner_handle) = match &inner {
                Some((path, handle)) => (*path, handle),
                None => (&folder.path[..], &folder.handle),
            };
            let is_closed = self.alone_has(rights, handle.as_raw_handle())
                && self.alone_can_unmount(path, &handle)
                && self.is_in_place(
                    inner_path,
                    inner_handle.as_raw_handle(),
                    handle.as_raw_handle(),
                );
            if !is_closed {
                return false;
            }
            inner = Some((path, handle));
        }
        true
    }

    /// Whether only trusted accounts can change where `path` leads: it and the folders that it names, and the same for each link
    /// among them. Links after `links_left` others aren't followed.
    fn alone_can_redirect(&self, path: &[u8], links_left: u32) -> bool {
        let path = bun_paths::Path::resolve(&[path]);
        let ancestors: Vec<&[u8]> = bun_paths::ancestors(&path[..]).collect();
        let mut parent: Option<OwnedHandle> = None;
        // From the root on, so that there is no link in front of the first one that is found.
        for &entry in ancestors.iter().rev() {
            let Some(handle) = Folder::open_entry(entry) else {
                return false;
            };
            if let Some(parent) = &parent
                && !self.is_in_place(entry, handle.as_raw_handle(), parent.as_raw_handle())
            {
                return false;
            }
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
            let parent = bun_paths::dirname(entry).unwrap_or(entry);
            let rest = bun_paths::strip_prefix(&path[..], entry).unwrap_or(b"");
            let target = bun_paths::Path::resolve(&[parent, &buf[..len], rest]);
            return links_left > 0 && self.alone_can_redirect(&target, links_left - 1);
        }
        true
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

struct Folder {
    handle: OwnedHandle,
    path: Vec<u8>,
}

fn join(parent: &[u8], name: &str) -> Vec<u8> {
    bun_paths::Path::from_parts(&[parent, name.as_bytes()]).to_vec()
}

/// Whether nothing below the folder at `path` is open, and no program from there runs.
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
            let options = crate::NtCreateFileOptions {
                access_mask: win32::DELETE | win32::FILE_READ_ATTRIBUTES | win32::SYNCHRONIZE,
                disposition: win32::FILE_OPEN,
                options: win32::FILE_OPEN_REPARSE_POINT | win32::FILE_SYNCHRONOUS_IO_NONALERT,
                attributes: 0,
                // This fails if it is open already.
                sharing_mode: 0,
            };
            let opened = (crate::nt_path(&path, Tag::unlink).ok())
                .and_then(|path| super::NtCreateFile(None, &path, options).ok());
            let Some(handle) = opened else {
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

    /// The folder that `path` leads to, if this user can make files and folders in it.
    fn open(path: &[u8]) -> Option<Folder> {
        let access = win32::READ_CONTROL | FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY;
        Folder::new(Folder::open_for(access, SHARE_ALL_BUT_DELETION, path)?)
    }

    /// The folder that `path` leads to, also if this process can't write to it.
    fn open_to_read(path: &[u8]) -> Option<Folder> {
        Folder::new(Folder::open_for(
            win32::READ_CONTROL,
            SHARE_ALL_BUT_DELETION,
            path,
        )?)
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

/// Whether the folder at `path` is there, and nobody else can access it.
pub fn find(path: &[u8]) -> bool {
    let folder = User::current().and_then(|user| user.make_private(path, win32::FILE_OPEN));
    folder.map(Folder::hold).is_some()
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
    of_other_processes: std::sync::OnceLock<Option<Vec<u8>>>,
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
                of_other_processes: std::sync::OnceLock::new(),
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

    /// For a process in a sandbox that has no folder of its user's to write to: where the other processes of this user write. It's
    /// only for files that are there already.
    pub fn of_other_processes(&self) -> Option<&[u8]> {
        if self.of_user().is_some() {
            return None;
        }
        self.of_other_processes
            .get_or_init(|| {
                let user = User::current().filter(|user| user.container.is_none())?;
                find_folder_to_read(&user, &self.preferred)
            })
            .as_deref()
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
    let open = |path: &[u8]| user.open_closed(path, Folder::open);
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
        path: user.make_new_in(&shared)?.hold_with_children(),
        is_lasting: false,
    })
}

/// For a process in a sandbox that can't write to a folder of this user: where the other processes of this user have their files.
fn find_folder_to_read(user: &User, preferred: &[u8]) -> Option<Vec<u8>> {
    let is_for_files = |folder: &Folder| user.may_add_files(folder);
    if bun_paths::is_fully_qualified(preferred)
        && let Some(folder) =
            (user.open_closed(preferred, Folder::open_to_read)).filter(is_for_files)
    {
        return Some(folder.path);
    }
    if let Some(folder) = find_folder_of_system(user, Folder::open_to_read).filter(is_for_files) {
        return Some(folder.path);
    }
    let profile = bun_core::strings::to_utf8_alloc(&profile_directory().ok()?);
    let local = Folder::find(&join(&Folder::find(&profile)?, r"AppData\Local"))?;
    ["Temp", "bun-temp"].into_iter().find_map(|name| {
        Folder::open_to_read(&join(&local, name))
            .filter(|folder| user.alone_can_change(folder))
            .filter(is_for_files)
            .map(|folder| folder.path)
    })
}

/// `preferred`, or the folder that every account of this Windows can make folders in.
fn find_parent_for_own_folder(user: &User, preferred: &[u8]) -> Option<Folder> {
    if bun_paths::is_fully_qualified(preferred)
        && let Some(folder) = Folder::open_for_folders(preferred)
        && (folder.is_named_by(preferred) || user.alone_can_redirect(preferred, MAX_LINKS))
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

fn find_folder_of_system(user: &User, open: fn(&[u8]) -> Option<Folder>) -> Option<Folder> {
    // SAFETY: the SID of a token is valid.
    let is_system = unsafe { IsWellKnownSid(user.sid.as_ptr(), LOCAL_SYSTEM) } != 0;
    let folder = is_system.then(query_folder_of_system)??;
    user.open_closed(&folder, open)
}

fn find_own_folder(user: &User) -> Option<Vec<u8>> {
    if let Some(folder) = find_folder_of_system(user, Folder::open) {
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

    #[test]
    fn a_new_folder_takes_the_place_of_one_that_no_process_uses() {
        let (parent, shared) = create_parent("numbered-folders");
        let user = User::current().unwrap();
        let make = || user.make_new_in(&shared).unwrap();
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

        drop(first);
        let third = make();
        assert_eq!(path_of(&third), path);
        assert!(is_empty(&path));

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
        while path_of(&make()) != path {
            std::thread::yield_now();
        }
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

        let loops = parent.join("loop");
        link(&loops, loops.clone());
        assert_eq!(find(&loops), None);

        for name in ["link", "link-to-link", "loop"] {
            std::fs::remove_dir(parent.join(name)).unwrap();
        }
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[test]
    fn a_folder_stays_while_a_program_runs_that_a_child_has_started() {
        let (parent, shared) = create_parent("folders-of-children");
        let user = User::current().unwrap();
        let make = || user.make_new_in(&shared).unwrap();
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
        while path_of(&make()) != path {
            std::thread::yield_now();
        }
        drop((shared, stdout));
        std::fs::remove_dir_all(&parent).unwrap();
    }
}
