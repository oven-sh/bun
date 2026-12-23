// Derived from Electron's fork of rescle:
// https://github.com/electron/rcedit/blob/e36b688b42df0e236922019ce14e0ea165dc176d/src/rescle.cc
// That is modified from Rescle, written by yoshio.okumura@gmail.com: http://code.google.com/p/rescle/
//
// Copyright (c) 2013 GitHub Inc.
//
// Permission is hereby granted, free of charge, to any person obtaining
// a copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to
// permit persons to whom the Software is furnished to do so, subject to
// the following conditions:
//
// The above copyright notice and this permission notice shall be
// included in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
// EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
// LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
// OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
// WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

//! Sets the icon and the version information of what `bun build --compile` writes.

use core::ffi::c_void;
use core::mem::{ManuallyDrop, MaybeUninit};
use core::ptr;
use std::collections::BTreeMap;

use bun_core::ffi::wstr_units;
use bun_core::strings::{ToUTF16Error, to_utf16_alloc_for_real};
use bun_core::vec::try_zeroed;
use bun_core::{WStr, WStrRef, bytes_of_mut, slice_as_bytes_mut, w};
use bun_windows_sys::{GENERIC_READ, HMODULE};

use super::kernel32::{
    LoadLibraryExW, MEMORY_BASIC_INFORMATION, PAGE_READONLY, PAGE_WRITECOPY, VirtualQuery,
};
use super::{
    BOOL, CreateFileW, DWORD, FALSE, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, HANDLE, LPCWSTR,
    OPEN_EXISTING, TRUE, Win32Error, check, get_full_path_name,
};
use crate::File;
use crate::windows_format::icon;
use crate::windows_format::version_info::{LANG_EN_US, VersionInfo, parse_version};

type HRSRC = *mut c_void;
type HGLOBAL = *mut c_void;
type ENUMRESNAMEPROCW = unsafe extern "system" fn(HMODULE, LPCWSTR, LPCWSTR, *mut c_void) -> BOOL;
type ENUMRESLANGPROCW =
    unsafe extern "system" fn(HMODULE, LPCWSTR, LPCWSTR, u16, *mut c_void) -> BOOL;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn FreeLibrary(hLibModule: HMODULE) -> BOOL;
    fn EnumResourceNamesW(
        hModule: HMODULE,
        lpType: LPCWSTR,
        lpEnumFunc: ENUMRESNAMEPROCW,
        lParam: *mut c_void,
    ) -> BOOL;
    fn EnumResourceLanguagesW(
        hModule: HMODULE,
        lpType: LPCWSTR,
        lpName: LPCWSTR,
        lpEnumFunc: ENUMRESLANGPROCW,
        lParam: *mut c_void,
    ) -> BOOL;
    fn FindResourceExW(hModule: HMODULE, lpType: LPCWSTR, lpName: LPCWSTR, wLanguage: u16)
    -> HRSRC;
    fn LoadResource(hModule: HMODULE, hResInfo: HRSRC) -> HGLOBAL;
    fn LockResource(hResData: HGLOBAL) -> *mut c_void;
    fn SizeofResource(hModule: HMODULE, hResInfo: HRSRC) -> DWORD;
    safe fn BeginUpdateResourceW(pFileName: WStrRef<'_>, bDeleteExistingResources: BOOL) -> HANDLE;
    fn UpdateResourceW(
        hUpdate: HANDLE,
        lpType: LPCWSTR,
        lpName: LPCWSTR,
        wLanguage: u16,
        lpData: *const c_void,
        cb: DWORD,
    ) -> BOOL;
    fn EndUpdateResourceW(hUpdate: HANDLE, fDiscard: BOOL) -> BOOL;
}

const RT_ICON: u16 = 3;
const RT_GROUP_ICON: u16 = 14;
const RT_VERSION: u16 = 16;
const VS_VERSION_INFO: u16 = 1;
const DEFAULT_ICON_GROUP: u16 = 1;

/// `MAKEINTRESOURCEW`
fn int_resource(id: u16) -> LPCWSTR {
    ptr::without_provenance(id.into())
}

/// All zero if Windows does not tell.
fn region_at(address: *const c_void) -> MEMORY_BASIC_INFORMATION {
    let mut region = MaybeUninit::zeroed();
    // SAFETY: a valid out-param of integers and pointers, which failure leaves all zero.
    unsafe {
        VirtualQuery(address, region.as_mut_ptr(), size_of_val(&region));
        region.assume_init()
    }
}

enum Name {
    Id(u16),
    /// Ends with a NUL.
    String(Vec<u16>),
}

impl Name {
    fn as_ptr(&self) -> LPCWSTR {
        match self {
            Self::Id(id) => int_resource(*id),
            Self::String(string) => string.as_ptr(),
        }
    }

    fn id(&self) -> Option<u16> {
        match self {
            Self::Id(id) => Some(*id),
            Self::String(_) => None,
        }
    }
}

/// An executable that is mapped for reading its resources.
struct Module(HMODULE);

impl Module {
    fn load(path: &WStr) -> Result<Self, Win32Error> {
        const MAX_PATH: usize = 260;
        const DONT_RESOLVE_DLL_REFERENCES: DWORD = 1;
        const LOAD_LIBRARY_AS_DATAFILE: DWORD = 2;
        let full_path = get_full_path_name(path).ok();
        let full_path = full_path.filter(|path| path.len() < MAX_PATH);
        let full_path = full_path.map(|path| [&path[..], &[0]].concat());
        let path = full_path.as_deref().map_or(path, WStr::from_slice_with_nul);
        let flags = DONT_RESOLVE_DLL_REFERENCES | LOAD_LIBRARY_AS_DATAFILE;
        // SAFETY: `path` is NUL-terminated, and no code of a data file runs.
        let module = unsafe { LoadLibraryExW(path.as_ptr(), ptr::null_mut(), flags) };
        if module.is_null() {
            return Err(Win32Error::get());
        }
        Ok(Self(module))
    }

    /// In the order of the file: strings, then numbers.
    fn names(&self, kind: u16) -> Vec<Name> {
        unsafe extern "system" fn push(
            _: HMODULE,
            _: LPCWSTR,
            name: LPCWSTR,
            names: *mut c_void,
        ) -> BOOL {
            let name = match u16::try_from(name.addr()) {
                Ok(id) => Name::Id(id),
                // SAFETY: what is not an id is a NUL-terminated string, valid during the call.
                Err(_) => Name::String([unsafe { wstr_units(name) }, &[0]].concat()),
            };
            // SAFETY: the pointer passed to `EnumResourceNamesW` below, which has not returned.
            unsafe { &mut *names.cast::<Vec<Name>>() }.push(name);
            TRUE
        }
        let mut names = Vec::<Name>::new();
        // SAFETY: the module is loaded, and `names` outlives the call.
        unsafe { EnumResourceNamesW(self.0, int_resource(kind), push, (&raw mut names).cast()) };
        names
    }

    fn ids(&self, kind: u16) -> Vec<u16> {
        self.names(kind).iter().filter_map(Name::id).collect()
    }

    fn languages(&self, kind: u16, name: &Name) -> Vec<u16> {
        unsafe extern "system" fn push(
            _: HMODULE,
            _: LPCWSTR,
            _: LPCWSTR,
            language: u16,
            languages: *mut c_void,
        ) -> BOOL {
            // SAFETY: the pointer passed to `EnumResourceLanguagesW` below, which has not returned.
            unsafe { &mut *languages.cast::<Vec<u16>>() }.push(language);
            TRUE
        }
        let (kind, name) = (int_resource(kind), name.as_ptr());
        let mut languages = Vec::<u16>::new();
        // SAFETY: the module is loaded, and `name` and `languages` outlive the call.
        unsafe { EnumResourceLanguagesW(self.0, kind, name, push, (&raw mut languages).cast()) };
        languages
    }

    /// `None` if the resource is missing or empty. What is outside of its file is cut off.
    fn data(&self, kind: u16, id: u16, language: u16) -> Option<&[u8]> {
        // SAFETY: the module is loaded, and each handle is checked before it is passed on.
        let (info, data, size) = unsafe {
            let info = FindResourceExW(self.0, int_resource(kind), int_resource(id), language);
            let info = (!info.is_null()).then_some(info)?;
            let global = LoadResource(self.0, info);
            let global = (!global.is_null()).then_some(global)?;
            (info, LockResource(global), SizeofResource(self.0, info))
        };
        if data.is_null() || size == 0 {
            return None;
        }
        let region = region_at(data);
        // `info` points into the file that lists the resource, which can be a `.mui` file.
        if region.AllocationBase != region_at(info).AllocationBase
            || !matches!(region.Protect, PAGE_READONLY | PAGE_WRITECOPY)
        {
            return Some(&[]);
        }
        let mapped = region.BaseAddress.addr() + region.RegionSize - data.addr();
        // SAFETY: readable pages of a view that stays until `self` drops. Nothing writes the file meanwhile.
        Some(unsafe { core::slice::from_raw_parts(data.cast(), mapped.min(size as usize)) })
    }

    fn versions(&self) -> Result<BTreeMap<u16, VersionInfo>, RescleError> {
        let mut versions = BTreeMap::new();
        for id in self.ids(RT_VERSION) {
            for language in self.languages(RT_VERSION, &Name::Id(id)) {
                let Some(data) = self.data(RT_VERSION, VS_VERSION_INFO, language) else {
                    break;
                };
                let version = VersionInfo::parse(data).ok_or(RescleError::InvalidVersionInfo)?;
                versions.insert(language, version);
            }
        }
        Ok(versions)
    }

    fn icon_groups(&self) -> IconGroups {
        let list = |kind| {
            let ids = self.ids(kind).into_iter();
            ids.flat_map(move |id| {
                let languages = self.languages(kind, &Name::Id(id)).into_iter();
                languages.map(move |language| (language, id))
            })
        };
        let group = list(RT_GROUP_ICON).min();
        let language = list(RT_ICON).chain(group).min();
        let language = language.map_or(LANG_EN_US, |(language, _)| language);
        let group = group.filter(|group| group.0 == language);
        let first = self.names(RT_GROUP_ICON).into_iter().next();
        IconGroups {
            id: group.map_or(DEFAULT_ICON_GROUP, |(_, id)| id),
            named: first.filter(|name| {
                name.id().is_none() && self.languages(RT_GROUP_ICON, name).contains(&language)
            }),
            language,
        }
    }
}

impl Drop for Module {
    fn drop(&mut self) {
        // SAFETY: the handle is from `LoadLibraryExW` and is freed only here.
        unsafe { FreeLibrary(self.0) };
    }
}

/// Changes to the resources of a file. Dropping it discards them.
struct Update(HANDLE);

impl Update {
    fn begin(path: &WStr) -> Result<Self, Win32Error> {
        let update = BeginUpdateResourceW(path.into(), FALSE);
        if update.is_null() {
            return Err(Win32Error::get());
        }
        Ok(Self(update))
    }

    /// Empty `data` deletes the resource.
    fn set(&self, kind: u16, name: &Name, language: u16, data: &[u8]) -> Result<(), Win32Error> {
        let (kind, name, len) = (int_resource(kind), name.as_ptr(), data.len() as DWORD);
        let data = data.first().map_or(ptr::null(), |_| data.as_ptr().cast());
        // SAFETY: the update has not ended, `name` is live, and `data` is readable for `len` bytes.
        check(unsafe { UpdateResourceW(self.0, kind, name, language, data, len) })
    }

    fn commit(self) -> Result<(), Win32Error> {
        // SAFETY: the update has not ended, and `drop` does not end it again.
        check(unsafe { EndUpdateResourceW(ManuallyDrop::new(self).0, FALSE) })
    }
}

impl Drop for Update {
    fn drop(&mut self) {
        // SAFETY: the update has not ended: `commit` does not get here.
        unsafe { EndUpdateResourceW(self.0, TRUE) };
    }
}

/// The groups to replace or add.
struct IconGroups {
    id: u16,
    /// It comes before the numbers, so Windows shows it as the icon of the file.
    named: Option<Name>,
    language: u16,
}

struct Icon {
    group: Vec<u8>,
    images: Vec<Vec<u8>>,
}

/// The text goes before the path.
#[derive(thiserror::Error, Debug)]
enum IconError {
    #[error("Cannot open icon file")]
    Open,
    #[error("Cannot read icon header for")]
    ReadHeader,
    #[error("Reserved header is not 0 or image type is not icon for")]
    NotAnIcon,
    #[error("Cannot read icon metadata for")]
    ReadEntries,
    #[error("Cannot read icon data for")]
    ReadImages,
}

impl Icon {
    /// What is past the end of the file reads as zeros.
    fn read(path: &WStr) -> Result<Self, IconError> {
        let file = CreateFileW(
            path,
            GENERIC_READ,
            FILE_SHARE_READ,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
        );
        let file = File::from(file.map_err(|_| IconError::Open)?);

        let mut header = icon::Header::default();
        file.pread_all(bytes_of_mut(&mut header), 0)
            .map_err(|_| IconError::ReadHeader)?;
        if !header.is_icon() {
            return Err(IconError::NotAnIcon);
        }

        let mut entries = vec![icon::Entry::default(); header.count.into()];
        file.pread_all(
            slice_as_bytes_mut(&mut entries),
            size_of_val(&header) as u64,
        )
        .map_err(|_| IconError::ReadEntries)?;

        let images = entries.iter().map(|entry| {
            let mut image = try_zeroed(entry.bytes_in_res as usize).ok()?;
            file.pread_all(&mut image, entry.image_offset.into()).ok()?;
            Some(image)
        });
        Ok(Self {
            images: images.collect::<Option<_>>().ok_or(IconError::ReadImages)?,
            group: icon::encode_group(header, &entries),
        })
    }
}

#[derive(thiserror::Error, Debug)]
pub enum RescleError {
    #[error("InvalidVersionFormat")]
    InvalidVersionFormat,
    #[error("FailedToLoadExecutable (Windows error {})", .0.int())]
    FailedToLoadExecutable(Win32Error),
    #[error("InvalidVersionInfo")]
    InvalidVersionInfo,
    #[error("FailedToSetIcon")]
    FailedToSetIcon,
    #[error("VersionInfoTooLarge")]
    VersionInfoTooLarge,
    #[error("FailedToCommit (Windows error {})", .0.int())]
    FailedToCommit(Win32Error),
    #[error(transparent)]
    Utf16(#[from] ToUTF16Error),
}

fn until_nul(text: &[u16]) -> &[u16] {
    &text[..text.iter().take_while(|&&unit| unit != 0).count()]
}

fn commit(
    exe_path: &WStr,
    versions: &[(u16, Vec<u8>)],
    icon: Option<(IconGroups, Icon)>,
) -> Result<(), Win32Error> {
    let update = Update::begin(exe_path)?;
    for (language, version) in versions {
        update.set(RT_VERSION, &Name::Id(VS_VERSION_INFO), *language, version)?;
    }
    if let Some((groups, icon)) = icon {
        let language = groups.language;
        update.set(RT_GROUP_ICON, &Name::Id(groups.id), language, &icon.group)?;
        if let Some(name) = groups.named.filter(|_| !icon.images.is_empty()) {
            update.set(RT_GROUP_ICON, &name, language, &icon.group)?;
        }
        for (image, id) in icon.images.iter().zip(icon::image_ids()) {
            update.set(RT_ICON, &Name::Id(id), language, image)?;
        }
    }
    update.commit()
}

pub fn set_windows_metadata(
    exe_path: &WStr,
    icon: Option<&[u8]>,
    title: Option<&[u8]>,
    publisher: Option<&[u8]>,
    version: Option<&[u8]>,
    description: Option<&[u8]>,
    copyright: Option<&[u8]>,
) -> Result<(), RescleError> {
    let version = version
        .map(|version| parse_version(version).ok_or(RescleError::InvalidVersionFormat))
        .transpose()?;
    let icon_path = icon.map(|icon| {
        let mut path = bun_paths::OSPath::from(bun_paths::without_trailing_sep(icon));
        bun_paths::to_native_in_place(path.as_mut_slice());
        path
    });

    let module = Module::load(exe_path).map_err(RescleError::FailedToLoadExecutable)?;
    let mut versions = module.versions()?;

    let icon = match icon_path.filter(|path| !until_nul(path).is_empty()) {
        Some(path) => match Icon::read(&path) {
            Ok(icon) => Some((module.icon_groups(), icon)),
            Err(err) => {
                let path = bun_core::fmt::utf16(until_nul(&path));
                bun_core::pretty_errorln!("{} '{}'", err, path);
                bun_core::Output::flush();
                return Err(RescleError::FailedToSetIcon);
            }
        },
        None => None,
    };
    // The file cannot be written while it is mapped.
    drop(module);

    let language = versions.keys().next().copied().unwrap_or(LANG_EN_US);
    let info = versions.entry(language).or_default();
    for (key, value) in [
        (w!("ProductName"), title),
        (w!("CompanyName"), publisher),
        (w!("FileDescription"), description),
        (w!("LegalCopyright"), copyright),
    ] {
        let Some(value) = value else { continue };
        let value = to_utf16_alloc_for_real(value, false)?;
        match until_nul(&value) {
            [] => {}
            value => info.set_string(key, value),
        }
    }
    if let Some(version) = version {
        info.set_version(version);
    }
    // Otherwise it says "bun.exe".
    info.set_string(w!("OriginalFilename"), &[]);

    let versions = versions
        .iter()
        .map(|(&language, info)| Some((language, info.serialize()?)))
        .collect::<Option<Vec<_>>>()
        .ok_or(RescleError::VersionInfoTooLarge)?;
    commit(exe_path, &versions, icon).map_err(RescleError::FailedToCommit)
}
