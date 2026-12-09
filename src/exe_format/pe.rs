// Windows PE sections use standard file alignment (typically 512 bytes)
// No special 16KB alignment needed like macOS code signing

use core::mem::size_of;
use core::ops::Range;

use crate::native_code::NativeCode;
use bun_sort::SortByNumber;

// New error types for PE manipulation
#[derive(thiserror::Error, strum::IntoStaticStr, Debug, Copy, Clone, Eq, PartialEq)]
pub enum Error {
    #[error("OutOfBounds")]
    OutOfBounds,
    #[error("BadAlignment")]
    BadAlignment,
    #[error("Overflow")]
    Overflow,
    #[error("InvalidPEFile")]
    InvalidPEFile,
    #[error("InvalidDOSSignature")]
    InvalidDOSSignature,
    #[error("InvalidPESignature")]
    InvalidPESignature,
    #[error("UnsupportedPEFormat")]
    UnsupportedPEFormat,
    #[error("InsufficientHeaderSpace")]
    InsufficientHeaderSpace,
    #[error("TooManySections")]
    TooManySections,
    #[error("SectionExists")]
    SectionExists,
    #[error("InvalidSecurityDirectory")]
    InvalidSecurityDirectory,
    #[error("SecurityDirInsideImage")]
    SecurityDirInsideImage,
    #[error("UnexpectedOverlayPresent")]
    UnexpectedOverlayPresent,
}

/// Windows PE Binary manipulation for codesigning standalone executables
pub struct PEFile {
    pub(crate) data: Vec<u8>,
    pub(crate) pe_header_offset: usize,
    pub(crate) section_headers_offset: usize,
    pub(crate) num_sections: u16,
}

#[derive(Copy, Clone)]
pub(crate) struct PELayout {
    pub(crate) pe_header_offset: usize,
    pub(crate) optional_header_offset: usize,
    pub(crate) section_headers_offset: usize,
    pub(crate) num_sections: u16,
}

// PE/COFF on-disk header structs are byte-packed (no padding) per spec, and may
// live at arbitrary byte offsets inside a `Vec<u8>` image, so `align_of` must be 1.
#[repr(C, packed)]
#[derive(Copy, Clone)]
pub(crate) struct DOSHeader {
    pub e_magic: u16,      // Magic number
    pub e_cblp: u16,       // Bytes on last page of file
    pub e_cp: u16,         // Pages in file
    pub e_crlc: u16,       // Relocations
    pub e_cparhdr: u16,    // Size of header in paragraphs
    pub e_minalloc: u16,   // Minimum extra paragraphs needed
    pub e_maxalloc: u16,   // Maximum extra paragraphs needed
    pub e_ss: u16,         // Initial relative SS value
    pub e_sp: u16,         // Initial SP value
    pub e_csum: u16,       // Checksum
    pub e_ip: u16,         // Initial IP value
    pub e_cs: u16,         // Initial relative CS value
    pub e_lfarlc: u16,     // Address of relocation table
    pub e_ovno: u16,       // Overlay number
    pub e_res: [u16; 4],   // Reserved words
    pub e_oemid: u16,      // OEM identifier (for e_oeminfo)
    pub e_oeminfo: u16,    // OEM information; e_oemid specific
    pub e_res2: [u16; 10], // Reserved words
    pub e_lfanew: u32,     // File address of new exe header
}

#[repr(C, packed)]
#[derive(Copy, Clone)]
pub(crate) struct PEHeader {
    pub signature: u32,               // PE signature
    pub machine: u16,                 // Machine type
    pub number_of_sections: u16,      // Number of sections
    pub time_date_stamp: u32,         // Time/date stamp
    pub pointer_to_symbol_table: u32, // Pointer to symbol table
    pub number_of_symbols: u32,       // Number of symbols
    pub size_of_optional_header: u16, // Size of optional header
    pub characteristics: u16,         // Characteristics
}

#[repr(C, packed)]
#[derive(Copy, Clone)]
pub(crate) struct OptionalHeader64 {
    pub magic: u16,                            // Magic number
    pub major_linker_version: u8,              // Major linker version
    pub minor_linker_version: u8,              // Minor linker version
    pub size_of_code: u32,                     // Size of code
    pub size_of_initialized_data: u32,         // Size of initialized data
    pub size_of_uninitialized_data: u32,       // Size of uninitialized data
    pub address_of_entry_point: u32,           // Address of entry point
    pub base_of_code: u32,                     // Base of code
    pub image_base: u64,                       // Image base
    pub section_alignment: u32,                // Section alignment
    pub file_alignment: u32,                   // File alignment
    pub major_operating_system_version: u16,   // Major OS version
    pub minor_operating_system_version: u16,   // Minor OS version
    pub major_image_version: u16,              // Major image version
    pub minor_image_version: u16,              // Minor image version
    pub major_subsystem_version: u16,          // Major subsystem version
    pub minor_subsystem_version: u16,          // Minor subsystem version
    pub win32_version_value: u32,              // Win32 version value
    pub size_of_image: u32,                    // Size of image
    pub size_of_headers: u32,                  // Size of headers
    pub checksum: u32,                         // Checksum
    pub subsystem: u16,                        // Subsystem
    pub dll_characteristics: u16,              // DLL characteristics
    pub size_of_stack_reserve: u64,            // Size of stack reserve
    pub size_of_stack_commit: u64,             // Size of stack commit
    pub size_of_heap_reserve: u64,             // Size of heap reserve
    pub size_of_heap_commit: u64,              // Size of heap commit
    pub loader_flags: u32,                     // Loader flags
    pub number_of_rva_and_sizes: u32,          // Number of RVA and sizes
    pub data_directories: [DataDirectory; 16], // Data directories
}

#[repr(C, packed)]
#[derive(Copy, Clone)]
pub(crate) struct DataDirectory {
    pub virtual_address: u32,
    pub size: u32,
}

#[repr(C, packed)]
#[derive(Copy, Clone)]
pub(crate) struct SectionHeader {
    pub name: [u8; 8],                // Section name
    pub virtual_size: u32,            // Virtual size
    pub virtual_address: u32,         // Virtual address
    pub size_of_raw_data: u32,        // Size of raw data
    pub pointer_to_raw_data: u32,     // Pointer to raw data
    pub pointer_to_relocations: u32,  // Pointer to relocations
    pub pointer_to_line_numbers: u32, // Pointer to line numbers
    pub number_of_relocations: u16,   // Number of relocations
    pub number_of_line_numbers: u16,  // Number of line numbers
    pub characteristics: u32,         // Characteristics
}

bun_core::impl_pod!(
    DOSHeader,
    PEHeader,
    OptionalHeader64,
    DataDirectory,
    SectionHeader,
);

pub(crate) const PE_SIGNATURE: u32 = 0x0000_4550; // "PE\0\0"
const DOS_SIGNATURE: u16 = 0x5A4D; // "MZ"
const OPTIONAL_HEADER_MAGIC_64: u16 = 0x020B;

// Section characteristics
const IMAGE_SCN_CNT_CODE: u32 = 0x0000_0020;
const IMAGE_SCN_CNT_INITIALIZED_DATA: u32 = 0x0000_0040;
const IMAGE_SCN_MEM_EXECUTE: u32 = 0x2000_0000;
const IMAGE_SCN_MEM_READ: u32 = 0x4000_0000;
const IMAGE_SCN_MEM_WRITE: u32 = 0x8000_0000;

// Directory indices and DLL characteristics
const IMAGE_DIRECTORY_ENTRY_RESOURCE: usize = 2;
pub(crate) const IMAGE_DIRECTORY_ENTRY_EXCEPTION: usize = 3;
const IMAGE_DIRECTORY_ENTRY_SECURITY: usize = 4;
pub(crate) const IMAGE_DIRECTORY_ENTRY_BASERELOC: usize = 5;
const IMAGE_DLLCHARACTERISTICS_FORCE_INTEGRITY: u16 = 0x0080;

pub const IMAGE_SUBSYSTEM_WINDOWS_GUI: u16 = 2;

// Section name constant for exact comparison
pub(crate) const BUN_SECTION_NAME: [u8; 8] = [b'.', b'b', b'u', b'n', 0, 0, 0, 0];

const NATIVE_SECTION_NAMES: [[u8; 8]; 3] = [*b".crdata\0", *b".ctext\0\0", *b".cdata\0\0"];
const LAST_SECTION_NAMES: [[u8; 8]; 2] = [*b".rsrc\0\0\0", *b".reloc\0\0"];

/// What edits resources moves the sections behind them, so these go behind `NativeCode`.
pub struct LastSections(Vec<(SectionHeader, Vec<u8>)>);

/// Adds to the addresses of the data, which are at the leaves of a tree of types, names and languages.
fn move_resources(tree: &mut [u8], by: u32) -> Result<(), Error> {
    const IS_TABLE: u32 = 1 << 31;
    let word = |tree: &[u8], at: usize| {
        let bytes = tree.get(at..).and_then(|rest| rest.first_chunk());
        Ok(u32::from_le_bytes(*bytes.ok_or(Error::OutOfBounds)?))
    };
    let (mut tables, mut leaves) = (vec![0], Vec::new());
    for _ in 0..3 {
        for table in core::mem::take(&mut tables) {
            let counts = word(tree, table + 12)?;
            for entry in 0..((counts & 0xffff) + (counts >> 16)) as usize {
                match word(tree, table + 16 + entry * 8 + 4)? {
                    offset if offset & IS_TABLE != 0 => tables.push((offset - IS_TABLE) as usize),
                    offset => leaves.push(offset as usize),
                }
            }
            if tables.len() + leaves.len() > tree.len() {
                return Err(Error::InvalidPEFile);
            }
        }
    }
    leaves.sort_numbers();
    leaves.dedup();
    for leaf in leaves {
        let address = word(tree, leaf)?.wrapping_add(by);
        tree[leaf..leaf + 4].copy_from_slice(&address.to_le_bytes());
    }
    Ok(())
}

fn lies_in_front(section: &SectionHeader, of: &SectionHeader) -> bool {
    let raw_end = u64::from(section.pointer_to_raw_data) + u64::from(section.size_of_raw_data);
    raw_end <= u64::from(of.pointer_to_raw_data) && section.virtual_address < of.virtual_address
}

fn view_at<T: bun_core::Pod>(buf: &[u8], off: usize) -> Result<&T, Error> {
    const { assert!(align_of::<T>() == 1) };
    let bytes = (buf.get(off..off + size_of::<T>())).ok_or(Error::OutOfBounds)?;
    Ok(&bun_core::cast_slice(bytes)[0])
}

fn view_at_mut<T: bun_core::Pod>(buf: &mut [u8], off: usize) -> Result<&mut T, Error> {
    const { assert!(align_of::<T>() == 1) };
    let bytes = (buf.get_mut(off..off + size_of::<T>())).ok_or(Error::OutOfBounds)?;
    Ok(&mut bun_core::cast_slice_mut(bytes)[0])
}

fn is_pow2(x: u32) -> bool {
    x != 0 && (x & (x - 1)) == 0
}

pub(crate) fn align_up_u32(v: u32, a: u32) -> Result<u32, Error> {
    if a == 0 {
        return Ok(v);
    }
    if !is_pow2(a) {
        return Err(Error::BadAlignment);
    }
    let add = a - 1;
    if v > u32::MAX - add {
        return Err(Error::Overflow);
    }
    Ok((v + add) & !add)
}

fn align_up_usize(v: usize, a: usize) -> Result<usize, Error> {
    if a == 0 {
        return Ok(v);
    }
    if (a & (a - 1)) != 0 {
        return Err(Error::BadAlignment);
    }
    let add = a - 1;
    if v > usize::MAX - add {
        return Err(Error::Overflow);
    }
    Ok((v + add) & !add)
}

impl PEFile {
    fn get_pe_header_mut(&mut self) -> Result<&mut PEHeader, Error> {
        view_at_mut::<PEHeader>(&mut self.data, self.pe_header_offset)
    }

    fn get_optional_header_mut(&mut self) -> Result<&mut OptionalHeader64, Error> {
        let offset = self.pe_header_offset + size_of::<PEHeader>();
        view_at_mut::<OptionalHeader64>(&mut self.data, offset)
    }

    pub(crate) fn get_section_headers(&self) -> Result<&[SectionHeader], Error> {
        let start = self.section_headers_offset;
        let size = size_of::<SectionHeader>() * self.num_sections as usize;
        let bytes = self
            .data
            .get(start..start + size)
            .ok_or(Error::OutOfBounds)?;
        Ok(bun_core::cast_slice(bytes))
    }

    pub fn init(pe_data: &[u8]) -> Result<Box<PEFile>, Error> {
        // 1. Reserve capacity as before
        let mut data: Vec<u8> = Vec::with_capacity(pe_data.len() + 64 * 1024);
        data.extend_from_slice(pe_data);

        let layout = Self::layout_of(&data)?;
        Ok(Box::new(Self::from_layout(data, layout)))
    }

    pub(crate) fn layout_of(data: &[u8]) -> Result<PELayout, Error> {
        // 2. Validate DOS header
        if data.len() < size_of::<DOSHeader>() {
            return Err(Error::InvalidPEFile);
        }

        let dos_header = view_at::<DOSHeader>(data, 0)?;
        if dos_header.e_magic != DOS_SIGNATURE {
            return Err(Error::InvalidDOSSignature);
        }

        // Bound e_lfanew against file size, not 0x1000
        if (dos_header.e_lfanew as usize) < size_of::<DOSHeader>() {
            return Err(Error::InvalidPEFile);
        }
        if dos_header.e_lfanew as usize > data.len().saturating_sub(size_of::<PEHeader>()) {
            return Err(Error::InvalidPEFile);
        }

        // 3. Read PE header
        let pe_off = dos_header.e_lfanew as usize;
        let pe_header = view_at::<PEHeader>(data, pe_off)?;
        if pe_header.signature != PE_SIGNATURE {
            return Err(Error::InvalidPESignature);
        }

        // 4. Compute optional_header_offset
        let optional_header_offset = pe_off + size_of::<PEHeader>();
        if data.len() < optional_header_offset + pe_header.size_of_optional_header as usize {
            return Err(Error::InvalidPEFile);
        }
        if (pe_header.size_of_optional_header as usize) < size_of::<OptionalHeader64>() {
            return Err(Error::InvalidPEFile);
        }

        // 5. Read optional header
        let size_of_optional_header = pe_header.size_of_optional_header;
        let number_of_sections = pe_header.number_of_sections;
        let optional_header = view_at::<OptionalHeader64>(data, optional_header_offset)?;
        if optional_header.magic != OPTIONAL_HEADER_MAGIC_64 {
            return Err(Error::UnsupportedPEFormat);
        }

        // Validate file_alignment and section_alignment
        if !is_pow2(optional_header.file_alignment) || !is_pow2(optional_header.section_alignment) {
            return Err(Error::BadAlignment);
        }
        // If section_alignment < 4096, then file_alignment == section_alignment
        if optional_header.section_alignment < 4096 {
            if optional_header.file_alignment != optional_header.section_alignment {
                return Err(Error::InvalidPEFile);
            }
        }

        // 6. Compute section_headers_offset
        let section_headers_offset = optional_header_offset + size_of_optional_header as usize;
        let num_sections = number_of_sections;
        if num_sections > 96 {
            // PE limit
            return Err(Error::TooManySections);
        }
        let section_headers_size = size_of::<SectionHeader>() * num_sections as usize;
        if data.len() < section_headers_offset + section_headers_size {
            return Err(Error::InvalidPEFile);
        }

        // 7. Validate each section's aligned virtual extent up front.
        let section_alignment = optional_header.section_alignment;
        for i in 0..num_sections as usize {
            let sh_off = section_headers_offset + i * size_of::<SectionHeader>();
            let section: SectionHeader = crate::read_struct(&data[sh_off..]);
            let vs_effective = section.virtual_size.max(section.size_of_raw_data);
            section
                .virtual_address
                .checked_add(align_up_u32(vs_effective, section_alignment)?)
                .ok_or(Error::Overflow)?;
        }

        Ok(PELayout {
            pe_header_offset: dos_header.e_lfanew as usize,
            optional_header_offset,
            section_headers_offset,
            num_sections,
        })
    }

    pub(crate) fn from_layout(data: Vec<u8>, layout: PELayout) -> PEFile {
        PEFile {
            data,
            pe_header_offset: layout.pe_header_offset,
            section_headers_offset: layout.section_headers_offset,
            num_sections: layout.num_sections,
        }
    }

    // deinit: Drop is automatic — Vec<u8> field freed; Box<PEFile> dropped by caller.

    /// Strip Authenticode signatures from the PE file
    pub(crate) fn strip_authenticode(&mut self) -> Result<(), Error> {
        let opt = self.get_optional_header_mut()?;

        // Read Security directory (index 4)
        let security = opt.data_directories[IMAGE_DIRECTORY_ENTRY_SECURITY];
        let sec_off_u32 = security.virtual_address; // file offset (not RVA)
        let sec_size_u32 = security.size;

        if sec_off_u32 == 0 || sec_size_u32 == 0 {
            return Ok(()); // nothing to strip
        }

        // Compute last_file_end from sections (reuse cached or recompute)
        let mut last_raw_end: u32 = 0;
        let sections = self.get_section_headers()?;
        for s in sections {
            let end = s.pointer_to_raw_data + s.size_of_raw_data;
            if end > last_raw_end {
                last_raw_end = end;
            }
        }

        let file_len = self.data.len();
        let sec_off = sec_off_u32 as usize;
        let sec_size = sec_size_u32 as usize;

        if sec_off >= file_len || sec_size == 0 {
            return Err(Error::InvalidSecurityDirectory);
        }
        if sec_off < last_raw_end as usize {
            return Err(Error::SecurityDirInsideImage);
        }

        // Remove certificate plus 8-byte padding at tail
        let end_raw = align_up_usize(sec_off + sec_size, 8)?;
        if end_raw > file_len {
            return Err(Error::InvalidSecurityDirectory);
        }

        if end_raw == file_len {
            self.data.truncate(sec_off);
        } else {
            let tail_len = file_len - end_raw;
            // Use copy_within for potentially overlapping memory regions
            self.data.copy_within(end_raw..file_len, sec_off);
            self.data.truncate(sec_off + tail_len);
        }

        let opt_after = self.get_optional_header_mut()?;

        // Zero Security directory entry
        opt_after.data_directories[IMAGE_DIRECTORY_ENTRY_SECURITY] = bun_core::ffi::zeroed();
        opt_after.dll_characteristics &= !IMAGE_DLLCHARACTERISTICS_FORCE_INTEGRITY;

        // Recompute checksum (recommended)
        self.recompute_pe_checksum()?;

        // After strip, ensure no remaining overlay beyond last section
        let after_strip_len = self.data.len();
        if (last_raw_end as usize) < after_strip_len {
            return Err(Error::UnexpectedOverlayPresent);
        }
        Ok(())
    }

    /// Recompute PE checksum according to Windows spec
    pub(crate) fn recompute_pe_checksum(&mut self) -> Result<(), Error> {
        // Zero checksum field before summing
        self.get_optional_header_mut()?.checksum = 0;

        let data = &self.data[..];
        let mut sum: u64 = 0;
        let mut i: usize = 0;

        // Sum 16-bit words
        while i + 1 < data.len() {
            let w: u16 = (data[i] as u16) | ((data[i + 1] as u16) << 8);
            sum += w as u64;
            sum = (sum & 0xffff) + (sum >> 16); // fold periodically
            i += 2;
        }
        // Odd trailing byte
        if (data.len() & 1) != 0 {
            sum += data[data.len() - 1] as u64;
        }

        // Fold to 16 bits, then add file length (no fold after: result is 32-bit).
        sum = (sum & 0xffff) + (sum >> 16);
        sum = (sum & 0xffff) + (sum >> 16);
        let final_sum: u32 = (sum as u32).wrapping_add(data.len() as u32);

        self.get_optional_header_mut()?.checksum = final_sum;
        Ok(())
    }

    /// `add_bun_section` puts the section behind every other one in the headers, in the file and in memory. Where
    /// something has been put behind it since, it stays and the file is refused.
    fn remove_bun_section(&mut self) -> Result<(), Error> {
        // Compare all 8 bytes exactly
        let is_bun_section = |section: &SectionHeader| section.name[0..8] == BUN_SECTION_NAME;
        let Some(position) = self.get_section_headers()?.iter().position(is_bun_section) else {
            return Ok(());
        };
        let last = match self.has_native_code()? {
            true => self.take_last_sections()?,
            false => LastSections(Vec::new()),
        };
        let behind = &self.get_section_headers()?[position + 1..];
        if let Some(&constants) = behind.first() {
            let names = behind.iter().map(|section| section.name);
            if !names.eq(NATIVE_SECTION_NAMES) {
                return Err(Error::SectionExists);
            }
            self.go_back_to_linked_functions(constants)?;
        }
        self.remove_sections_from(position)?;
        self.put_back(last)
    }

    fn remove_sections_from(&mut self, position: usize) -> Result<(), Error> {
        let sections = self.get_section_headers()?;
        let (first, count) = (sections[position], sections.len() - position);
        let raw_start = first.pointer_to_raw_data as usize;
        let mut front = sections[..position].iter();
        if !front.all(|section| lies_in_front(section, &first)) || raw_start > self.data.len() {
            return Err(Error::SectionExists);
        }
        self.data.truncate(raw_start);
        let header_start = self.section_headers_offset + size_of::<SectionHeader>() * position;
        self.data[header_start..][..size_of::<SectionHeader>() * count].fill(0);
        self.get_pe_header_mut()?.number_of_sections -= count as u16;
        self.num_sections -= count as u16;
        Ok(())
    }

    fn take_last_sections(&mut self) -> Result<LastSections, Error> {
        let mut taken = Vec::new();
        for name in LAST_SECTION_NAMES.into_iter().rev() {
            let sections = self.get_section_headers()?;
            if let Some((&last, front)) = sections.split_last()
                && last.name == name
                && front.iter().all(|section| lies_in_front(section, &last))
            {
                let (position, size) = (front.len(), last.size_of_raw_data.min(last.virtual_size));
                let bytes = (self.data.get(last.pointer_to_raw_data as usize..))
                    .and_then(|rest| rest.get(..size as usize));
                taken.insert(0, (last, bytes.ok_or(Error::OutOfBounds)?.to_vec()));
                self.remove_sections_from(position)?;
            }
        }
        Ok(LastSections(taken))
    }

    fn has_native_code(&self) -> Result<bool, Error> {
        let mut sections = self.get_section_headers()?.iter();
        Ok(sections.any(|section| section.name == NATIVE_SECTION_NAMES[0]))
    }

    fn go_back_to_linked_functions(&mut self, constants: SectionHeader) -> Result<(), Error> {
        let directories = self.get_optional_header_mut()?.data_directories;
        let moved = directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION].virtual_address;
        let Some(offset) = moved.checked_sub(constants.virtual_address) else {
            return Ok(());
        };
        let note = (offset as usize + constants.pointer_to_raw_data as usize)
            .checked_sub(size_of::<DataDirectory>());
        let linked = note.and_then(|at| bun_core::read_prefix(self.data.get(at..)?));
        self.get_optional_header_mut()?.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION] =
            linked.ok_or(Error::OutOfBounds)?;
        Ok(())
    }

    fn put_back(&mut self, last: LastSections) -> Result<(), Error> {
        for (old, bytes) in last.0 {
            let zeros = old.virtual_size - bytes.len() as u32;
            let new = self.append_section(old.name, [&bytes, &[]], zeros, old.characteristics)?;
            let by = new.virtual_address.wrapping_sub(old.virtual_address);
            let has_resources = old.name == LAST_SECTION_NAMES[0];
            let directory = &mut self.get_optional_header_mut()?.data_directories
                [match has_resources {
                    true => IMAGE_DIRECTORY_ENTRY_RESOURCE,
                    false => IMAGE_DIRECTORY_ENTRY_BASERELOC,
                }];
            let offset = directory.virtual_address.wrapping_sub(old.virtual_address);
            if offset >= bytes.len() as u32 {
                continue;
            }
            directory.virtual_address = new.virtual_address + offset;
            if has_resources {
                let section = &mut self.data[new.pointer_to_raw_data as usize..][..bytes.len()];
                move_resources(&mut section[offset as usize..], by)?;
            }
        }
        Ok(())
    }

    /// The least PointerToRawData among the sections that have data in the file. Without any: the end of the file.
    fn first_raw_data(&self) -> Result<u32, Error> {
        let end_of_file = u32::try_from(self.data.len()).expect("int cast");
        Ok(self
            .get_section_headers()?
            .iter()
            .filter(|section| section.size_of_raw_data > 0)
            .map(|section| section.pointer_to_raw_data)
            .fold(end_of_file, u32::min))
    }

    /// Add a new section to the PE file for storing Bun module data
    pub fn add_bun_section(&mut self, data_to_embed: &[u8], holds_code: bool) -> Result<(), Error> {
        // Strip Authenticode (before any addition)
        self.strip_authenticode()?;

        // A template that is itself a compiled executable gives up its payload
        self.remove_bun_section()?;

        self.append_section(
            BUN_SECTION_NAME,
            [&(data_to_embed.len() as u64).to_le_bytes(), data_to_embed],
            0,
            IMAGE_SCN_CNT_INITIALIZED_DATA
                | IMAGE_SCN_MEM_READ
                | if holds_code { IMAGE_SCN_MEM_EXECUTE } else { 0 },
        )?;
        self.recompute_pe_checksum()
    }

    /// Before `add_bun_section`, for `add_native_code`.
    pub fn make_way_for_native_code(&mut self) -> Result<LastSections, Error> {
        self.strip_authenticode()?;
        self.remove_bun_section()?;
        self.make_room_for_headers(1 + NATIVE_SECTION_NAMES.len())?;
        self.take_last_sections()
    }

    /// After `add_bun_section`: the address of what `add_native_code` adds, and what goes ahead of its `RUNTIME_FUNCTION`s:
    /// where those so far lie, and a copy of them.
    pub fn place_for_native_code(&mut self) -> Result<(u32, Vec<u8>), Error> {
        let opt = self.get_optional_header_mut()?;
        let address = opt.size_of_image;
        let linked = opt.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION];
        let DataDirectory {
            virtual_address,
            size,
        } = linked;
        let note = bun_core::bytes_of(&linked);
        if size == 0 {
            return Ok((address, note.to_vec()));
        }
        let start = self.get_section_headers()?.iter().find_map(|section| {
            let offset = virtual_address.checked_sub(section.virtual_address)?;
            (offset.checked_add(size)? <= section.size_of_raw_data)
                .then(|| section.pointer_to_raw_data as usize + offset as usize)
        });
        let functions = start.and_then(|start| self.data.get(start..)?.get(..size as usize));
        let functions = functions.ok_or(Error::OutOfBounds)?;
        Ok((address, [note, functions].concat()))
    }

    /// `functions`: where the bytes have that and their own `RUNTIME_FUNCTION`s. The system looks in one place only.
    pub fn add_native_code(
        &mut self,
        native: NativeCode<'_>,
        functions: Range<u32>,
        last: LastSections,
    ) -> Result<(), Error> {
        let address = self.get_optional_header_mut()?.size_of_image;
        let (front, data) = native.bytes.split_at(native.data as usize);
        let (constants, code) = front.split_at(native.code as usize);
        let zeros = (native.end - native.bytes.len() as u64) as u32;
        let parts = [
            (constants, 0, IMAGE_SCN_CNT_INITIALIZED_DATA),
            (code, 0, IMAGE_SCN_CNT_CODE | IMAGE_SCN_MEM_EXECUTE),
            (
                data,
                zeros,
                IMAGE_SCN_CNT_INITIALIZED_DATA | IMAGE_SCN_MEM_WRITE,
            ),
        ];
        for (name, (bytes, zeros, kind)) in NATIVE_SECTION_NAMES.into_iter().zip(parts) {
            self.append_section(name, [bytes, &[]], zeros, kind | IMAGE_SCN_MEM_READ)?;
        }
        let first = functions.start + size_of::<DataDirectory>() as u32;
        self.get_optional_header_mut()?.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION] =
            DataDirectory {
                virtual_address: address + first,
                size: functions.end - first,
            };
        self.put_back(last)?;
        self.recompute_pe_checksum()
    }

    pub(crate) fn remove_native_code(&mut self) -> Result<(), Error> {
        if !self.has_native_code()? {
            return Ok(());
        }
        self.strip_authenticode()?;
        self.remove_bun_section()
    }

    pub(crate) fn add_sections_for_native_code(&mut self) -> Result<(), Error> {
        let last = self.make_way_for_native_code()?;
        for name in [BUN_SECTION_NAME].into_iter().chain(NATIVE_SECTION_NAMES) {
            let characteristics = IMAGE_SCN_CNT_INITIALIZED_DATA | IMAGE_SCN_MEM_READ;
            self.append_section(name, [&[0; 8], &[]], 0, characteristics)?;
        }
        self.put_back(last)
    }

    /// Returns the size of the headers with that many more.
    fn make_room_for_headers(&mut self, count: usize) -> Result<u32, Error> {
        // PE limit
        if self.num_sections as usize + count > 96 {
            return Err(Error::TooManySections);
        }
        let new_headers_end = self.section_headers_offset
            + size_of::<SectionHeader>() * (self.num_sections as usize + count);
        let new_size_of_headers = align_up_u32(
            u32::try_from(new_headers_end).expect("int cast"),
            self.get_optional_header_mut()?.file_alignment,
        )?;

        // Where the data of the first section begins right behind the table, all data moves back.
        if new_size_of_headers > self.first_raw_data()? {
            crate::pe_ranges::make_room_for_section_headers(self, count)
                .map_err(|_| Error::InsufficientHeaderSpace)?;
        }
        if new_size_of_headers > self.first_raw_data()? {
            return Err(Error::InsufficientHeaderSpace);
        }
        Ok(new_size_of_headers)
    }

    /// `zeros` follow the parts in memory.
    fn append_section(
        &mut self,
        name: [u8; 8],
        parts: [&[u8]; 2],
        zeros: u32,
        characteristics: u32,
    ) -> Result<SectionHeader, Error> {
        let opt = self.get_optional_header_mut()?;
        let (file_alignment, section_alignment) = (opt.file_alignment, opt.section_alignment);
        let new_size_of_headers = self.make_room_for_headers(1)?;
        let first_raw = self.first_raw_data()?;
        let section_headers = self.get_section_headers()?;

        // Placement calculations
        // Recompute last_file_end and last_va_end after strip
        let mut last_file_end: u32 = 0;
        let mut last_va_end: u32 = 0;
        for section in section_headers {
            let file_end = section.pointer_to_raw_data + section.size_of_raw_data;
            if file_end > last_file_end {
                last_file_end = file_end;
            }
            // Use effective virtual size (max of virtual_size and size_of_raw_data)
            let vs_effective = section.virtual_size.max(section.size_of_raw_data);
            let va_end = section.virtual_address + align_up_u32(vs_effective, section_alignment)?;
            if va_end > last_va_end {
                last_va_end = va_end;
            }
        }

        let payload_len =
            u32::try_from(parts[0].len() + parts[1].len()).map_err(|_| Error::Overflow)?;
        let raw_size = align_up_u32(payload_len, file_alignment)?;
        let new_va = align_up_u32(last_va_end, section_alignment)?;
        let new_raw = align_up_u32(last_file_end, file_alignment)?;

        // Resize & zero only the new section area
        let new_file_size = new_raw as usize + raw_size as usize;
        self.data.resize(new_file_size, 0);
        self.data[new_raw as usize..new_file_size].fill(0);

        // Write the new SectionHeader by byte copy
        let sh = SectionHeader {
            name,
            virtual_size: payload_len.checked_add(zeros).ok_or(Error::Overflow)?,
            virtual_address: new_va,
            size_of_raw_data: raw_size,
            pointer_to_raw_data: new_raw,
            pointer_to_relocations: 0,
            pointer_to_line_numbers: 0,
            number_of_relocations: 0,
            number_of_line_numbers: 0,
            characteristics,
        };

        let new_sh_off =
            self.section_headers_offset + size_of::<SectionHeader>() * self.num_sections as usize;
        // Bounds check against first_raw (not file length)
        if new_sh_off + size_of::<SectionHeader>() > first_raw as usize {
            return Err(Error::InsufficientHeaderSpace);
        }
        crate::write_struct(&mut self.data[new_sh_off..], &sh);

        // Write payload
        let (first, rest) = self.data[new_raw as usize..].split_at_mut(parts[0].len());
        first.copy_from_slice(parts[0]);
        rest[..parts[1].len()].copy_from_slice(parts[1]);

        // Update headers
        self.get_pe_header_mut()?.number_of_sections += 1;
        self.num_sections += 1;

        let opt_after = self.get_optional_header_mut()?;
        opt_after.size_of_headers = new_size_of_headers.max(opt_after.size_of_headers);
        // Calculate size_of_image: aligned end of last section
        let section_va_end = new_va.checked_add(sh.virtual_size).ok_or(Error::Overflow)?;
        opt_after.size_of_image = align_up_u32(section_va_end, opt_after.section_alignment)?;

        // Security directory must be zero (signature invalidated by change)
        opt_after.data_directories[IMAGE_DIRECTORY_ENTRY_SECURITY] = bun_core::ffi::zeroed();

        // Do not touch size_of_initialized_data (leave as is)
        Ok(sh)
    }

    /// Set the Windows subsystem field in the optional header. Does not recompute the checksum.
    pub fn set_subsystem(&mut self, subsystem: u16) -> Result<(), Error> {
        self.get_optional_header_mut()?.subsystem = subsystem;
        Ok(())
    }

    /// Write the modified PE file
    pub fn write(&self, writer: &mut impl std::io::Write) -> crate::Result<()> {
        writer.write_all(&self.data)?;
        Ok(())
    }

    pub fn len(&self) -> usize {
        self.data.len()
    }
}

// External C interface declarations - these are implemented in C++ bindings
// (src/jsc/bindings/c-bindings.cpp). The C++ code uses Windows PE APIs to
// directly access the .bun section from the current process memory without
// loading the entire executable.
unsafe extern "C" {
    // Not `safe fn`: the first call fills two plain statics, a race from two threads.
    pub fn Bun__getStandaloneModuleGraphPELength() -> u64;
    pub fn Bun__getStandaloneModuleGraphPEData() -> *mut u8;
}

#[cfg(test)]
mod tests {
    use super::Error::*;
    use super::*;
    use crate::image::Architecture;
    use crate::pe_ranges::tests::{
        edit_dos_header, edit_optional, edit_pe_header, edit_section, toy_pe,
    };

    fn assert_init_error(expected: Error, edit: impl FnOnce(&mut Vec<u8>)) {
        let mut bytes = toy_pe(Architecture::X86_64);
        edit(&mut bytes);
        assert_eq!(PEFile::init(&bytes).err(), Some(expected));
        assert_eq!(PEFile::layout_of(&bytes).err(), Some(expected));
    }

    #[test]
    fn init_copies_bytes_and_layout() {
        let bytes = toy_pe(Architecture::X86_64);
        let layout = PEFile::layout_of(&bytes).unwrap();
        assert_eq!(layout.pe_header_offset, size_of::<DOSHeader>());
        assert_eq!(layout.optional_header_offset, 88);
        assert_eq!(layout.section_headers_offset, 328);
        assert_eq!(layout.num_sections, 7);

        let file = PEFile::init(&bytes).unwrap();
        assert!(file.data == bytes);
        assert_eq!(file.pe_header_offset, layout.pe_header_offset);
        assert_eq!(file.section_headers_offset, layout.section_headers_offset);
        assert_eq!(file.num_sections, layout.num_sections);
    }

    #[test]
    fn a_template_with_a_payload_gives_it_up() {
        let bytes = toy_pe(Architecture::X86_64);
        let with_payload = |template: &[u8], payload: &[u8]| {
            let mut file = PEFile::init(template).unwrap();
            file.add_bun_section(payload, false).unwrap();
            file.data
        };
        let small = with_payload(&bytes, b"small");
        let large = with_payload(&bytes, &[7; 100_000]);
        assert!(small.len() < large.len());
        assert!(with_payload(&large, b"small") == small);
        assert!(with_payload(&small, &[7; 100_000]) == large);
        assert_eq!(PEFile::layout_of(&small).unwrap().num_sections, 8);
    }

    #[test]
    fn native_code_gets_sections_and_joins_the_function_table() {
        const PAGE: u32 = 0x1000;
        let mut template = toy_pe(Architecture::X86_64);
        let (mut address, size) = (0, 24);
        edit_section(&mut template, 5, |section| {
            section.virtual_size = size;
            address = section.virtual_address;
        });
        edit_optional(&mut template, |optional| {
            optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION] = DataDirectory {
                virtual_address: address,
                size,
            };
        });
        let mut bytes = [7; 4 * PAGE as usize];
        bytes[56..64].copy_from_slice(bun_core::slice_as_bytes(&[address, size]));
        let native = NativeCode {
            bytes: &bytes,
            code: PAGE.into(),
            data: (3 * PAGE).into(),
            end: (9 * PAGE).into(),
        };
        let write = |template: &[u8], native: Option<NativeCode<'_>>| {
            let mut file = PEFile::init(template).unwrap();
            let last = native.map(|_| file.make_way_for_native_code().unwrap());
            file.add_bun_section(b"payload", false).unwrap();
            if let Some((native, last)) = native.zip(last) {
                let ahead = file.place_for_native_code().unwrap().1;
                assert_eq!((ahead.len(), &ahead[..8]), (32, &bytes[56..64]));
                file.add_native_code(native, 56..100, last).unwrap();
            }
            file
        };

        let mut file = write(&template, Some(native));
        let sections = file.get_section_headers().unwrap();
        let start = sections[6].virtual_address + PAGE;
        let found: Vec<_> = (sections[7..].iter())
            .map(|it| {
                let access = it.characteristics >> 29;
                let sizes = (it.size_of_raw_data / PAGE, it.virtual_size / PAGE);
                (it.name, (it.virtual_address - start) / PAGE, sizes, access)
            })
            .collect();
        let [constants, code, data] = NATIVE_SECTION_NAMES;
        let expected = [
            (constants, 0, (1, 1), 0b010),
            (code, 1, (2, 2), 0b011),
            (data, 3, (1, 6), 0b110),
            (LAST_SECTION_NAMES[1], 9, (0, 0), 0b010),
        ];
        assert_eq!(found, expected);
        let optional = *file.get_optional_header_mut().unwrap();
        let functions = optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION];
        assert_eq!(
            [functions.virtual_address, functions.size],
            [start + 64, 36]
        );
        let relocations = optional.data_directories[IMAGE_DIRECTORY_ENTRY_BASERELOC];
        assert_eq!({ relocations.virtual_address }, start + 9 * PAGE);
        assert_eq!({ optional.size_of_image }, start + 10 * PAGE);

        assert!(write(&file.data, Some(native)).data == file.data);
        let (again, plain) = (write(&file.data, None), write(&template, None));
        let places = |file: &PEFile| -> Vec<_> {
            let sections = file.get_section_headers().unwrap().iter();
            sections.map(|it| (it.name, it.virtual_address)).collect()
        };
        assert_eq!(places(&again), places(&plain));
        let mut kept = template.clone();
        crate::pe_ranges::prepare_for_native_code(&mut kept, true).unwrap();
        assert!(write(&kept, Some(native)).data == file.data);
    }

    #[test]
    fn resources_are_moved_once_each() {
        const TABLE: u32 = 1 << 31;
        let table = |entries: [u32; 2]| [0, 0, 0, 0x1_0001, 7, entries[0], 8, entries[1]];
        let tree = |first: u32, second: u32| -> Vec<u8> {
            let tables = [
                table([TABLE | 32, 96]),
                table([TABLE | 64; 2]),
                table([96, 100]),
            ];
            let words = tables.as_flattened().iter().chain([&first, &second]);
            words.flat_map(|word| word.to_le_bytes()).collect()
        };
        let mut moved = tree(0x5000, 0x5010);
        move_resources(&mut moved, 0x3000).unwrap();
        assert_eq!(moved, tree(0x8000, 0x8010));
        assert_eq!(move_resources(&mut moved[..99], 1), Err(Error::OutOfBounds));
    }

    #[test]
    fn a_payload_with_a_section_behind_it_is_refused() {
        let mut file = PEFile::init(&toy_pe(Architecture::X86_64)).unwrap();
        file.add_bun_section(b"first", false).unwrap();
        let mut bytes = file.data;
        edit_section(&mut bytes, 7, |section| section.name = *b".other\0\0");
        let mut file = PEFile::init(&bytes).unwrap();
        file.add_bun_section(b"second", false).unwrap();
        let mut bytes = file.data;
        edit_section(&mut bytes, 7, |section| section.name = BUN_SECTION_NAME);
        edit_section(&mut bytes, 8, |section| section.name = *b".other\0\0");
        let mut file = PEFile::init(&bytes).unwrap();
        assert_eq!(
            file.add_bun_section(b"third", false).err(),
            Some(SectionExists)
        );
    }

    #[test]
    fn init_rejects_malformed_dos_and_pe_headers() {
        assert_init_error(InvalidPEFile, |bytes| bytes.truncate(32));
        assert_init_error(InvalidDOSSignature, |bytes| {
            edit_dos_header(bytes, |header| {
                header.e_magic = 0;
                header.e_lfanew = 0;
            });
        });
        assert_init_error(InvalidPEFile, |bytes| {
            edit_dos_header(bytes, |header| header.e_lfanew = 8);
        });
        assert_init_error(InvalidPEFile, |bytes| {
            let file_size = bytes.len() as u32;
            edit_dos_header(bytes, |header| header.e_lfanew = file_size);
        });
        assert_init_error(InvalidPESignature, |bytes| {
            edit_pe_header(bytes, |header| {
                header.signature = 0;
                header.size_of_optional_header = 0;
            });
        });
        assert_init_error(InvalidPEFile, |bytes| {
            edit_pe_header(bytes, |header| header.size_of_optional_header = 16);
            edit_optional(bytes, |optional| optional.magic = 0);
        });
    }

    #[test]
    fn init_rejects_malformed_optional_header_and_sections() {
        assert_init_error(UnsupportedPEFormat, |bytes| {
            edit_optional(bytes, |optional| {
                optional.magic = 0x010b;
                optional.file_alignment = 3;
            });
        });
        assert_init_error(BadAlignment, |bytes| {
            edit_optional(bytes, |optional| optional.file_alignment = 3);
            edit_pe_header(bytes, |header| header.number_of_sections = 97);
        });
        assert_init_error(InvalidPEFile, |bytes| {
            edit_optional(bytes, |optional| optional.section_alignment = 1024);
        });
        assert_init_error(TooManySections, |bytes| {
            edit_pe_header(bytes, |header| header.number_of_sections = 97);
        });
        assert_init_error(InvalidPEFile, |bytes| {
            let layout = PEFile::layout_of(bytes).unwrap();
            bytes.truncate(layout.section_headers_offset + size_of::<SectionHeader>());
        });
        assert_init_error(Overflow, |bytes| {
            edit_section(bytes, 0, |section| section.virtual_address = u32::MAX);
        });
    }
}
