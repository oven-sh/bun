// Windows PE sections use standard file alignment (typically 512 bytes)
// No special 16KB alignment needed like macOS code signing

use core::mem::size_of;
use core::ops::Range;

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

// Directory indices and DLL characteristics
const IMAGE_DIRECTORY_ENTRY_SECURITY: usize = 4;
const IMAGE_DLLCHARACTERISTICS_FORCE_INTEGRITY: u16 = 0x0080;

pub const IMAGE_SUBSYSTEM_WINDOWS_GUI: u16 = 2;

// Section name constant for exact comparison
pub(crate) const BUN_SECTION_NAME: [u8; 8] = [b'.', b'b', b'u', b'n', 0, 0, 0, 0];
// A payload with compiled code: the pages that hold the code, and the data in front of them and behind them, without a gap.
const BUN_DATA_SECTION_NAME: [u8; 8] = *b".bundata";
const BUN_CODE_SECTION_NAME: [u8; 8] = *b".buncode";

pub(crate) fn is_payload_section(section: &SectionHeader) -> bool {
    [
        BUN_SECTION_NAME,
        BUN_DATA_SECTION_NAME,
        BUN_CODE_SECTION_NAME,
    ]
    .contains(&section.name)
}

/// The sections of the payload, among the headers. A `.bun` section is all of one.
fn find_payload_sections(sections: &[SectionHeader]) -> Option<Range<usize>> {
    let first = sections.iter().position(is_payload_section)?;
    if sections[first].name == BUN_SECTION_NAME {
        return Some(first..first + 1);
    }
    let continues = |(previous, next): &(&SectionHeader, &SectionHeader)| {
        let end = previous.virtual_address.checked_add(previous.virtual_size);
        is_payload_section(next) && end == Some(next.virtual_address)
    };
    let pairs = sections[first..].iter().zip(&sections[first + 1..]);
    Some(first..first + 1 + pairs.take_while(continues).count())
}

struct PayloadSection {
    name: [u8; 8],
    characteristics: u32,
    /// Relative to the start of the payload's first section.
    range: Range<u32>,
}

impl PayloadSection {
    fn whole(size: u32, holds_code: bool) -> PayloadSection {
        PayloadSection {
            name: BUN_SECTION_NAME,
            characteristics: IMAGE_SCN_CNT_INITIALIZED_DATA
                | IMAGE_SCN_MEM_READ
                | if holds_code { IMAGE_SCN_MEM_EXECUTE } else { 0 },
            range: 0..size,
        }
    }

    fn split_at_code(size: u32, code: Range<u32>) -> Vec<PayloadSection> {
        let data = |range: Range<u32>| PayloadSection {
            name: BUN_DATA_SECTION_NAME,
            characteristics: IMAGE_SCN_CNT_INITIALIZED_DATA | IMAGE_SCN_MEM_READ,
            range,
        };
        let sections = [
            data(0..code.start),
            PayloadSection {
                name: BUN_CODE_SECTION_NAME,
                characteristics: IMAGE_SCN_CNT_CODE | IMAGE_SCN_MEM_READ | IMAGE_SCN_MEM_EXECUTE,
                range: code.clone(),
            },
            data(code.end..size),
        ];
        sections
            .into_iter()
            .filter(|section| !section.range.is_empty())
            .collect()
    }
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

    #[cfg(test)]
    pub(crate) fn init(pe_data: &[u8]) -> Result<Box<PEFile>, Error> {
        Self::from_vec(pe_data.to_vec())
    }

    pub fn from_vec(data: Vec<u8>) -> Result<Box<PEFile>, Error> {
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
        // The spec sums 16-bit words and adds each carry back in. Pairs of words fold to the same sum.
        let (pairs, rest) = data.as_chunks::<4>();
        let mut last = [0u8; 4];
        last[..rest.len()].copy_from_slice(rest);
        let pairs = pairs.iter().chain([&last]);
        let mut sum: u64 = pairs.map(|&it| u64::from(u32::from_le_bytes(it))).sum();

        // Fold to 16 bits, then add file length (no fold after: result is 32-bit).
        while sum > 0xffff {
            sum = (sum & 0xffff) + (sum >> 16);
        }
        let final_sum: u32 = (sum as u32).wrapping_add(data.len() as u32);

        self.get_optional_header_mut()?.checksum = final_sum;
        Ok(())
    }

    /// `add_bun_section` puts the payload behind every other section in the headers, in the file and in memory. Where
    /// something has been put behind it since, it stays and the file is refused.
    fn remove_bun_section(&mut self) -> Result<(), Error> {
        let sections = self.get_section_headers()?;
        let Some(payload) = find_payload_sections(sections) else {
            return Ok(());
        };
        let first = &sections[payload.start];
        let (raw_start, address) = (first.pointer_to_raw_data, first.virtual_address);
        let is_in_front = |section: &SectionHeader| {
            let raw_end =
                u64::from(section.pointer_to_raw_data) + u64::from(section.size_of_raw_data);
            raw_end <= u64::from(raw_start) && section.virtual_address < address
        };
        let is_last =
            payload.end == sections.len() && sections[..payload.start].iter().all(is_in_front);
        if !is_last || raw_start as usize > self.data.len() {
            return Err(Error::SectionExists);
        }
        let (first_header, count) = (payload.start, payload.len());
        crate::pe_unwind::remove_rows(&mut self.data, address)?;
        self.data.truncate(raw_start as usize);
        let header_start = self.section_headers_offset + size_of::<SectionHeader>() * first_header;
        self.data[header_start..][..size_of::<SectionHeader>() * count].fill(0);
        self.num_sections -= count as u16;
        self.get_pe_header_mut()?.number_of_sections = self.num_sections;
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

    /// SizeOfHeaders with that many more sections. Where the data of the first section begins right behind the table, all
    /// data moves back.
    fn make_room_for_section_headers(&mut self, count: usize) -> Result<u32, Error> {
        let section_count = self.num_sections as usize + count;
        if section_count > 96 {
            // PE limit
            return Err(Error::TooManySections);
        }
        let file_alignment = self.get_optional_header_mut()?.file_alignment;
        let headers_end = self.section_headers_offset + size_of::<SectionHeader>() * section_count;
        let size_of_headers = align_up_u32(
            u32::try_from(headers_end).expect("int cast"),
            file_alignment,
        )?;
        if size_of_headers > self.first_raw_data()? {
            crate::pe_ranges::make_room_for_section_headers(self, count)
                .map_err(|_| Error::InsufficientHeaderSpace)?;
        }
        match size_of_headers <= self.first_raw_data()? {
            true => Ok(size_of_headers),
            false => Err(Error::InsufficientHeaderSpace),
        }
    }

    /// Adds the payload, behind its length, as the last section. `code`: where it holds compiled code. The pages that do
    /// are a section of their own then, and executable; in a file whose table of sections has no room for that, the one
    /// section is. The code gets unwind information too.
    pub fn add_bun_section(
        &mut self,
        data_to_embed: &[u8],
        code: Option<Range<u64>>,
    ) -> Result<(), Error> {
        // 1. Strip Authenticode (before any addition)
        self.strip_authenticode()?;

        // 2. Read the alignments
        let opt = self.get_optional_header_mut()?;
        let (file_alignment, section_alignment) = (opt.file_alignment, opt.section_alignment);

        // 3. A template that is itself a compiled executable gives up its payload
        self.remove_bun_section()?;

        // 8 for LE length prefix
        let payload_len = u32::try_from(data_to_embed.len() + 8).map_err(|_| Error::Overflow)?;

        // 4. Choose the sections and make room for their headers
        let mut payload_sections = vec![PayloadSection::whole(payload_len, code.is_some())];
        if let Some(code) = &code {
            let pages = crate::pages_of_code(code, payload_len.into(), section_alignment.into());
            let pages = pages.start as u32..pages.end as u32;
            // A payload begins with data: its length.
            if pages.start > 0 && !pages.is_empty() {
                let split = PayloadSection::split_at_code(payload_len, pages);
                let section_count = self.num_sections as usize + split.len();
                if section_count <= crate::pe_ranges::MAX_SECTIONS_FOR_DETOURS {
                    payload_sections = split;
                }
            }
        }
        let new_size_of_headers = match self.make_room_for_section_headers(payload_sections.len()) {
            Err(Error::InsufficientHeaderSpace) if payload_sections.len() > 1 => {
                payload_sections = vec![PayloadSection::whole(payload_len, true)];
                self.make_room_for_section_headers(1)?
            }
            result => result?,
        };
        let code = code
            .filter(|code| !code.is_empty() && code.end <= data_to_embed.len() as u64)
            .map(|code| code.start as u32..code.end as u32);
        let rows = match code {
            Some(code) => {
                let size = code.end - code.start;
                crate::pe_unwind::make_room_for_rows(self, size, payload_sections.len())?;
                crate::pe_unwind::NewRows::plan(&self.data, size)?.zip(Some(code.start))
            }
            None => None,
        };
        let record_offset = align_up_u32(payload_len, 4)?;
        let mut size = payload_len;
        if let Some((rows, _)) = &rows {
            let rows_size = u32::try_from(rows.size()).map_err(|_| Error::Overflow)?;
            size = record_offset
                .checked_add(rows_size)
                .ok_or(Error::Overflow)?;
            if let Some(last) = payload_sections.last_mut() {
                last.range.end = size;
            }
        }
        let section_headers = self.get_section_headers()?;

        // 5. Placement calculations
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

        let raw_size = align_up_u32(size, file_alignment)?;
        let new_va = align_up_u32(last_va_end, section_alignment)?;
        let section_va_end = new_va.checked_add(size).ok_or(Error::Overflow)?;
        let new_raw = align_up_u32(last_file_end, file_alignment)?;

        // 6. Resize & zero only the new section area
        let new_file_size = new_raw as usize + raw_size as usize;
        self.data.resize(new_file_size, 0);
        self.data[new_raw as usize..new_file_size].fill(0);

        // 7. Write the new SectionHeaders by byte copy
        for section in &payload_sections {
            let range = &section.range;
            let sh = SectionHeader {
                name: section.name,
                virtual_size: range.end - range.start,
                virtual_address: new_va + range.start,
                size_of_raw_data: align_up_u32(range.end - range.start, file_alignment)?,
                pointer_to_raw_data: new_raw + range.start,
                pointer_to_relocations: 0,
                pointer_to_line_numbers: 0,
                number_of_relocations: 0,
                number_of_line_numbers: 0,
                characteristics: section.characteristics,
            };
            let new_sh_off = self.section_headers_offset
                + size_of::<SectionHeader>() * self.num_sections as usize;
            crate::write_struct(&mut self.data[new_sh_off..], &sh);
            self.num_sections += 1;
        }

        // 8. Write payload
        // At data[new_raw ..]: write u64 LE length prefix, then data
        let new_raw_usize = new_raw as usize;
        self.data[new_raw_usize..new_raw_usize + 8]
            .copy_from_slice(&(data_to_embed.len() as u64).to_le_bytes());
        self.data[new_raw_usize + 8..new_raw_usize + 8 + data_to_embed.len()]
            .copy_from_slice(data_to_embed);

        // 9. Update headers
        self.get_pe_header_mut()?.number_of_sections = self.num_sections;

        if let Some((rows, code_offset)) = rows {
            let end = new_va + record_offset;
            let end_in_file = new_raw_usize + record_offset as usize;
            rows.write(&mut self.data, new_va + 8 + code_offset, end, end_in_file)?;
        }

        let opt_after = self.get_optional_header_mut()?;
        opt_after.size_of_headers = new_size_of_headers.max(opt_after.size_of_headers);
        // Calculate size_of_image: aligned end of last section
        opt_after.size_of_image = align_up_u32(section_va_end, opt_after.section_alignment)?;

        // Security directory must be zero (signature invalidated by change)
        opt_after.data_directories[IMAGE_DIRECTORY_ENTRY_SECURITY] = bun_core::ffi::zeroed();

        // Do not touch size_of_initialized_data (leave as is)

        // 10. Recompute checksum (recommended)
        self.recompute_pe_checksum()?;
        Ok(())
    }

    /// Returns whether the file has changed.
    pub fn write_payload_rows(
        &mut self,
        rows: &crate::pe_unwind::PayloadRows,
    ) -> Result<bool, Error> {
        let has_changed = rows.write(&mut self.data)?;
        if has_changed {
            self.recompute_pe_checksum()?;
        }
        Ok(has_changed)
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

/// For a template that is cut before it gets another payload. A cut ends the table of functions behind its last row. Where that is
/// the row of the payload and begins a page, the table is a page short of the next section once the row is out.
pub fn remove_payload(pe: &mut Vec<u8>) -> Result<(), Error> {
    let layout = PEFile::layout_of(pe)?;
    let mut file = PEFile::from_layout(core::mem::take(pe), layout);
    let result = (file.strip_authenticode()).and_then(|()| file.remove_bun_section());
    *pe = file.data;
    result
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
    fn checksum_is_the_sum_of_words_with_their_carries() {
        for (fill, tail) in [0x00, 0x5a, 0xff]
            .into_iter()
            .flat_map(|it| (0..4).map(move |n| (it, n)))
        {
            let mut bytes = toy_pe(Architecture::X86_64);
            edit_optional(&mut bytes, |optional| optional.checksum = 0);
            bytes.resize(bytes.len().next_multiple_of(4) + (1 << 18) + tail, fill);
            let words = bytes
                .chunks(2)
                .map(|it| u32::from(it[0]) | u32::from(*it.get(1).unwrap_or(&0)) << 8);
            let fold = |sum: u32| (sum & 0xffff) + (sum >> 16);
            let sum = words.fold(0, |sum, word| fold(sum + word));
            let expected = sum + bytes.len() as u32;

            let mut file = PEFile::from_vec(bytes).unwrap();
            file.recompute_pe_checksum().unwrap();
            assert_eq!(
                { file.get_optional_header_mut().unwrap().checksum },
                expected
            );
        }
    }

    #[test]
    fn a_template_with_a_payload_gives_it_up() {
        let bytes = toy_pe(Architecture::X86_64);
        let with_payload = |template: &[u8], payload: &[u8]| {
            let mut file = PEFile::init(template).unwrap();
            file.add_bun_section(payload, None).unwrap();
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
    fn a_payload_with_a_section_behind_it_is_refused() {
        let mut file = PEFile::init(&toy_pe(Architecture::X86_64)).unwrap();
        file.add_bun_section(b"first", None).unwrap();
        let mut bytes = file.data;
        edit_section(&mut bytes, 7, |section| section.name = *b".other\0\0");
        let mut file = PEFile::init(&bytes).unwrap();
        file.add_bun_section(b"second", None).unwrap();
        let mut bytes = file.data;
        edit_section(&mut bytes, 7, |section| section.name = BUN_SECTION_NAME);
        edit_section(&mut bytes, 8, |section| section.name = *b".other\0\0");
        let mut file = PEFile::init(&bytes).unwrap();
        assert_eq!(
            file.add_bun_section(b"third", None).err(),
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
