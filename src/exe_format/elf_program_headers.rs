use core::mem::size_of;
use core::ops::Range;

use bun_sys::elf::{PT_INTERP, PT_LOAD};

pub(crate) use crate::elf::PF_W;
use crate::elf::{
    Elf64_Ehdr, Elf64_Phdr, Elf64_Shdr, SHN_LORESERVE, SHT_NOBITS, read_ehdr, validate_elf64_le,
};
use crate::image::ImageError;
use crate::{read_struct, write_struct};

// In PT_LOOS..=PT_HIOS: the kernel and every libc skip it.
pub const PT_BUN_RESERVED: u32 = 0x6fb0_0001;
/// Spans the payload's segments. llvm-strip writes a second copy of a section that no single segment contains.
pub const PT_BUN_PAYLOAD: u32 = 0x6fb0_0002;
pub(crate) const PT_NULL: u32 = 0;
pub(crate) const PT_NOTE: u32 = 4;
pub(crate) const PT_PHDR: u32 = 6;
// FreeBSD reads program headers from the first page only (imgact_elf.c, phdr_in_zero_page).
const MAX_TABLE_END_OFFSET: u64 = 4096;
// Linux refuses a table that is larger than a page (binfmt_elf.c, load_elf_phdrs).
const MAX_TABLE_SIZE: u64 = 4096;
// A tool that gives the file a longer path of the loader (patchelf --set-interpreter) puts a segment of its own at the start of
// the file: the ELF header, the table, and the path behind it. Up to this offset the table can then grow where it is.
// It is not the page size: `self_interp_is_nix_store` reads as many bytes for the table and the path on every machine.
const FRONT_SIZE: u64 = 4096;
const PATH_ALIGNMENT: u64 = 8;
const EHDR_SIZE: u64 = size_of::<Elf64_Ehdr>() as u64;
const SECTION_HEADER_SIZE: usize = size_of::<Elf64_Shdr>();
const SHT_NULL: u32 = 0;
const EI_OSABI: usize = 7;
const ELFOSABI_FREEBSD: u8 = 9;
// Type of the note named "Bun\0" whose descriptor is room for the program header table.
pub(crate) const NT_BUN_PROGRAM_HEADER_ROOM: u32 = 1;

const PN_XNUM: u16 = 0xffff;
const PROGRAM_HEADER_SIZE: usize = size_of::<Elf64_Phdr>();
const PROGRAM_HEADER_ALIGNMENT: u64 = 8;
const ROOM_NOTE_NAME: &[u8] = b"Bun\0";

/// `PT_BUN_PAYLOAD`, data before the compiled code, the code, data after it.
pub const PAYLOAD_SEGMENT_COUNT: usize = 4;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct ReservedSegment {
    pub header_index: usize,
    pub header_count: usize,
    pub address: u64,
}

pub fn find_reserved_segment(elf: &[u8]) -> Option<ReservedSegment> {
    let ehdr = read_header(elf).ok()?;
    let headers: Vec<Elf64_Phdr> =
        bytes_at(elf, ehdr.e_phoff, table_size(usize::from(ehdr.e_phnum)))?
            .as_chunks::<PROGRAM_HEADER_SIZE>()
            .0
            .iter()
            .map(|bytes| read_struct::<Elf64_Phdr>(bytes))
            .collect();
    let is_reserved = |header: &Elf64_Phdr| header.p_type == PT_BUN_RESERVED;
    let header_index = headers.iter().position(is_reserved)?;
    Some(ReservedSegment {
        header_index,
        header_count: headers[header_index..]
            .iter()
            .take_while(|header| is_reserved(header))
            .count(),
        address: headers[header_index].p_vaddr,
    })
}

pub(crate) fn read_header(elf: &[u8]) -> Result<Elf64_Ehdr, ImageError> {
    validate_elf64_le(elf).map_err(|_| ImageError::UnrecognizedExecutable)?;
    let ehdr = read_ehdr(elf);
    let uses_extended_numbering = ehdr.e_phnum == PN_XNUM
        || usize::from(ehdr.e_shnum) >= SHN_LORESERVE
        || (ehdr.e_shnum == 0 && ehdr.e_shoff != 0);
    let program_headers = HeaderTable {
        offset: ehdr.e_phoff,
        count: ehdr.e_phnum,
        entry_size: ehdr.e_phentsize,
    };
    let section_headers = HeaderTable {
        offset: ehdr.e_shoff,
        count: ehdr.e_shnum,
        entry_size: ehdr.e_shentsize,
    };
    if uses_extended_numbering
        || !program_headers.is_in_file::<Elf64_Phdr>(elf.len())
        || !section_headers.is_in_file::<Elf64_Shdr>(elf.len())
    {
        return Err(ImageError::MalformedHeaders);
    }
    Ok(ehdr)
}

pub(crate) fn bytes_at(bytes: &[u8], offset: u64, size: u64) -> Option<&[u8]> {
    let offset = usize::try_from(offset).ok()?;
    let size = usize::try_from(size).ok()?;
    bytes.get(offset..)?.get(..size)
}

fn bytes_at_mut(bytes: &mut [u8], offset: u64, size: u64) -> Option<&mut [u8]> {
    let offset = usize::try_from(offset).ok()?;
    let size = usize::try_from(size).ok()?;
    bytes.get_mut(offset..)?.get_mut(..size)
}

const fn table_size(header_count: usize) -> u64 {
    (header_count * PROGRAM_HEADER_SIZE) as u64
}

struct HeaderTable {
    offset: u64,
    count: u16,
    entry_size: u16,
}

impl HeaderTable {
    fn is_in_file<Entry>(&self, file_size: usize) -> bool {
        let has_expected_entries =
            self.count == 0 || usize::from(self.entry_size) == size_of::<Entry>();
        let size = u64::from(self.count) * size_of::<Entry>() as u64;
        let end = self.offset.checked_add(size);
        has_expected_entries && end.is_some_and(|end| end <= file_size as u64)
    }
}

#[repr(C)]
#[derive(Copy, Clone)]
pub(crate) struct NoteHeader {
    pub(crate) name_size: u32,
    pub(crate) descriptor_size: u32,
    pub(crate) note_type: u32,
}
bun_core::impl_pod!(NoteHeader);

#[derive(Copy, Clone)]
struct FileExtent {
    offset: u64,
    size: u64,
}

struct TableLocation {
    file_offset: u64,
    capacity: usize,
    address: Option<u64>,
    front: Option<Front>,
}

/// The path of the loader, which lies behind the table, and where it goes so that the table can grow up to it.
#[derive(Copy, Clone)]
struct MovedPath {
    from: u64,
    to: u64,
    size: u64,
    /// The section header that names the same bytes (`.interp`).
    section: Option<usize>,
}

/// A segment at the start of the file in which nothing follows the table but the path of the loader.
#[derive(Copy, Clone)]
struct Front {
    address: u64,
    path: Option<MovedPath>,
}

impl MovedPath {
    fn resolve_section(&self, front_address: u64, section: Elf64_Shdr) -> Elf64_Shdr {
        Elf64_Shdr {
            sh_addr: front_address.wrapping_add(self.to),
            sh_offset: self.to,
            sh_size: self.size,
            ..section
        }
    }
}

impl Front {
    fn is_segment(&self, header: &Elf64_Phdr) -> bool {
        header.p_type == PT_LOAD && header.p_offset == 0 && header.p_vaddr == self.address
    }

    /// `header` as `ProgramHeaderTable::write` leaves it.
    fn resolve(&self, header: Elf64_Phdr) -> Elf64_Phdr {
        match self.path {
            _ if self.is_segment(&header) => Elf64_Phdr {
                p_filesz: header.p_filesz.max(FRONT_SIZE),
                p_memsz: header.p_memsz.max(FRONT_SIZE),
                ..header
            },
            Some(path) if header.p_type == PT_INTERP && header.p_offset == path.from => {
                Elf64_Phdr {
                    p_offset: path.to,
                    p_vaddr: self.address.wrapping_add(path.to),
                    p_paddr: self.address.wrapping_add(path.to),
                    ..header
                }
            }
            _ => header,
        }
    }

    fn section_entry_offset(&self, ehdr: &Elf64_Ehdr) -> Option<u64> {
        let index = self.path?.section? as u64;
        ehdr.e_shoff
            .checked_add(index.checked_mul(SECTION_HEADER_SIZE as u64)?)
    }

    fn is_in_file(&self, elf: &[u8], ehdr: &Elf64_Ehdr) -> bool {
        let has_section = self.path.is_none_or(|path| path.section.is_none())
            || self
                .section_entry_offset(ehdr)
                .is_some_and(|offset| bytes_at(elf, offset, SECTION_HEADER_SIZE as u64).is_some());
        has_section && bytes_at(elf, 0, FRONT_SIZE).is_some()
    }

    /// Moves the path and says so in its section header. `is_in_file` holds.
    fn move_path(&self, elf: &mut [u8], ehdr: &Elf64_Ehdr) {
        let Some(path) = self.path else {
            return;
        };
        let (from, to, size) = (path.from as usize, path.to as usize, path.size as usize);
        elf.copy_within(from..from + size, to);
        elf[from..to.min(from + size)].fill(0);
        let entry = self
            .section_entry_offset(ehdr)
            .and_then(|offset| bytes_at_mut(elf, offset, SECTION_HEADER_SIZE as u64));
        if let Some(entry) = entry {
            let section = path.resolve_section(self.address, read_struct(entry));
            write_struct(entry, &section);
        }
    }
}

fn intersects(offset: u64, size: u64, window: &Range<u64>) -> bool {
    size > 0 && offset < window.end && offset.saturating_add(size) > window.start
}

fn load_segments(headers: &[Elf64_Phdr]) -> impl Iterator<Item = Elf64_Phdr> {
    let loads = headers.iter().filter(|load| load.p_type == PT_LOAD);
    loads.copied()
}

/// Where the table can grow without leaving offset 64. patchelf takes it to be there: what it makes longer it writes
/// behind the ELF header wherever the file has free bytes, and then the table where the file says the table is. A table
/// that has moved behind free bytes is overwritten so. `None` unless the file says of every byte behind the table what it is.
fn find_front(elf: &[u8], ehdr: &Elf64_Ehdr, headers: &[Elf64_Phdr]) -> Option<TableLocation> {
    let table_end = EHDR_SIZE + table_size(headers.len());
    if ehdr.e_phoff != EHDR_SIZE || table_end > FRONT_SIZE {
        return None;
    }
    let window = table_end..FRONT_SIZE;
    // Linux before 5.18 takes the first segment for the whole file, Linux since 5.18 the last that holds the table.
    let load = headers.iter().find(|header| header.p_type == PT_LOAD)?;
    if load.p_offset != 0 || load.p_filesz < table_end {
        return None;
    }
    let bytes = bytes_at(elf, window.start, window.end - window.start)?;

    let mut path_segment: Option<&Elf64_Phdr> = None;
    for header in headers
        .iter()
        .filter(|header| !core::ptr::eq(*header, load))
    {
        if header.p_type == PT_LOAD && header.p_offset < FRONT_SIZE {
            return None;
        }
        if !intersects(header.p_offset, header.p_filesz, &window) {
            continue;
        }
        let is_inside =
            header.p_offset >= window.start && header.p_filesz <= window.end - header.p_offset;
        if header.p_type != PT_INTERP || !is_inside || path_segment.is_some() {
            return None;
        }
        path_segment = Some(header);
    }
    // Without section headers nothing says that no section lies there.
    let section_table_size = u64::from(ehdr.e_shnum) * SECTION_HEADER_SIZE as u64;
    let sections = bytes_at(elf, ehdr.e_shoff, section_table_size).filter(|_| ehdr.e_shnum > 0)?;
    let mut path_section = None;
    for (index, entry) in sections
        .as_chunks::<SECTION_HEADER_SIZE>()
        .0
        .iter()
        .enumerate()
    {
        let section: Elf64_Shdr = read_struct(entry);
        let has_no_bytes = matches!(section.sh_type, SHT_NULL | SHT_NOBITS);
        if has_no_bytes || !intersects(section.sh_offset, section.sh_size, &window) {
            continue;
        }
        let names_path = path_segment.is_some_and(|path| {
            section.sh_offset == path.p_offset && section.sh_size <= window.end - path.p_offset
        });
        if !names_path || path_section.is_some() {
            return None;
        }
        path_section = Some(index);
    }
    // Bytes that nothing names are not free: patchelf leaves a section header where it was, and fills what a path left.
    let path_bytes = path_segment.map_or(window.end..window.end, |path| {
        path.p_offset..path.p_offset + path.p_filesz
    });
    let is_zero = |range: Range<u64>| {
        let range = (range.start - window.start) as usize..(range.end - window.start) as usize;
        bytes[range].iter().all(|byte| *byte == 0)
    };
    if !is_zero(window.start..path_bytes.start) || !is_zero(path_bytes.end..window.end) {
        return None;
    }
    // Where the segment is shorter, it grows over zeros that no other segment may map.
    let front_end = load.p_vaddr.checked_add(FRONT_SIZE)?;
    let is_in_the_way = |other: &Elf64_Phdr| {
        other.p_type == PT_LOAD
            && !core::ptr::eq(other, load)
            && other.p_vaddr < front_end
            && other.p_vaddr.saturating_add(other.p_memsz) > load.p_vaddr
    };
    if load.p_memsz < FRONT_SIZE && headers.iter().any(is_in_the_way) {
        return None;
    }

    let path = path_segment.map(|path| MovedPath {
        from: path.p_offset,
        to: path
            .p_offset
            .max((FRONT_SIZE - path.p_filesz) & !(PATH_ALIGNMENT - 1)),
        size: path.p_filesz,
        section: path_section,
    });
    let front = Front {
        address: load.p_vaddr,
        path: path.filter(|path| path.to != path.from),
    };
    let table_end = path.map_or(FRONT_SIZE, |path| path.to);
    let capacity = ((table_end - EHDR_SIZE) / PROGRAM_HEADER_SIZE as u64) as usize;
    let table = FileExtent {
        offset: EHDR_SIZE,
        size: table_size(capacity),
    };
    let loads = load_segments(headers).map(|load| front.resolve(load));
    Some(TableLocation {
        file_offset: EHDR_SIZE,
        capacity,
        address: Some(find_table_address(loads, table)?),
        front: Some(front),
    })
}

pub(crate) fn note_alignment(segment_alignment: u64) -> usize {
    if segment_alignment == 8 { 8 } else { 4 }
}

pub(crate) fn find_note_descriptor(
    notes: &[u8],
    alignment: usize,
    name: &[u8],
    note_type: u32,
) -> Option<Range<usize>> {
    let mut note_start = 0usize;
    loop {
        let name_start = note_start.checked_add(size_of::<NoteHeader>())?;
        let header: NoteHeader = read_struct(notes.get(note_start..name_start)?);
        let name_end = name_start.checked_add(header.name_size as usize)?;
        let descriptor_start = name_end.checked_next_multiple_of(alignment)?;
        let descriptor_end = descriptor_start.checked_add(header.descriptor_size as usize)?;
        let note_name = notes.get(name_start..name_end)?;
        if descriptor_end > notes.len() {
            return None;
        }
        if header.note_type == note_type && note_name == name {
            return Some(descriptor_start..descriptor_end);
        }
        note_start = descriptor_end.checked_next_multiple_of(alignment)?;
    }
}

fn find_room_descriptor(elf: &[u8], segment: &Elf64_Phdr) -> Option<FileExtent> {
    let notes = bytes_at(elf, segment.p_offset, segment.p_filesz)?;
    let descriptor = find_note_descriptor(
        notes,
        note_alignment(segment.p_align),
        ROOM_NOTE_NAME,
        NT_BUN_PROGRAM_HEADER_ROOM,
    )?;
    Some(FileExtent {
        offset: segment.p_offset + descriptor.start as u64,
        size: descriptor.len() as u64,
    })
}

// Linux before 5.18 computes AT_PHDR as the first segment's p_vaddr - p_offset + e_phoff.
fn find_table_address(
    mut loads: impl Iterator<Item = Elf64_Phdr>,
    table: FileExtent,
) -> Option<u64> {
    let table_end = table.offset.checked_add(table.size)?;
    loads
        .find(|load| load.p_offset == 0 && table_end <= load.p_filesz)
        .and_then(|load| load.p_vaddr.checked_add(table.offset))
}

fn compute_room_capacity(room: FileExtent, os_abi: u8) -> usize {
    let max_size = match os_abi {
        ELFOSABI_FREEBSD => MAX_TABLE_END_OFFSET.saturating_sub(room.offset),
        _ => MAX_TABLE_SIZE,
    };
    (room.size.min(max_size) / PROGRAM_HEADER_SIZE as u64) as usize
}

fn find_room(elf: &[u8], headers: &[Elf64_Phdr]) -> Option<TableLocation> {
    let room = headers
        .iter()
        .filter(|segment| segment.p_type == PT_NOTE)
        .find_map(|segment| find_room_descriptor(elf, segment))?;
    if !room.offset.is_multiple_of(PROGRAM_HEADER_ALIGNMENT) {
        return None;
    }
    let address = find_table_address(load_segments(headers), room)?;
    Some(TableLocation {
        file_offset: room.offset,
        capacity: compute_room_capacity(room, *elf.get(EI_OSABI)?),
        address: Some(address),
        front: None,
    })
}

pub(crate) struct ProgramHeaderTable {
    pub(crate) headers: Vec<Elf64_Phdr>,
    capacity: usize,
    file_offset: u64,
    address: Option<u64>,
    front: Option<Front>,
    previous_file_offset: u64,
    previous_count: usize,
}

impl ProgramHeaderTable {
    pub(crate) fn read(elf: &[u8], ehdr: &Elf64_Ehdr) -> Result<ProgramHeaderTable, ImageError> {
        let count = usize::from(ehdr.e_phnum);
        let current = FileExtent {
            offset: ehdr.e_phoff,
            size: table_size(count),
        };
        let headers: Vec<Elf64_Phdr> = bytes_at(elf, current.offset, current.size)
            .ok_or(ImageError::MalformedHeaders)?
            .as_chunks::<PROGRAM_HEADER_SIZE>()
            .0
            .iter()
            .map(|bytes| read_struct(bytes))
            .collect();
        let location = find_room(elf, &headers)
            .filter(|room| room.capacity >= count)
            .or_else(|| find_front(elf, ehdr, &headers))
            .unwrap_or_else(|| TableLocation {
                file_offset: current.offset,
                capacity: count,
                address: find_table_address(load_segments(&headers), current),
                front: None,
            });
        Ok(ProgramHeaderTable {
            headers,
            capacity: location.capacity,
            file_offset: location.file_offset,
            address: location.address,
            front: location.front,
            previous_file_offset: current.offset,
            previous_count: count,
        })
    }

    pub(crate) fn capacity(&self) -> usize {
        self.capacity
    }

    pub(crate) fn end_file_offset(&self) -> u64 {
        self.file_offset + table_size(self.capacity)
    }

    pub(crate) fn insert_by_address(&mut self, header: Elf64_Phdr) {
        let next_by_address = self.headers.iter().position(|other| {
            matches!(other.p_type, PT_LOAD | PT_BUN_RESERVED) && other.p_vaddr > header.p_vaddr
        });
        let after_last_load = self
            .headers
            .iter()
            .rposition(|other| other.p_type == PT_LOAD)
            .map(|index| index + 1);
        let index = next_by_address
            .or(after_last_load)
            .unwrap_or(self.headers.len());
        self.headers.insert(index, header);
    }

    /// Nothing is written if it fails.
    pub(crate) fn write(&mut self, elf: &mut [u8]) -> Result<(), ImageError> {
        if self.headers.len() > self.capacity {
            return Err(ImageError::HeaderRoomExhausted);
        }
        let ehdr_bytes = bytes_at(elf, 0, size_of::<Elf64_Ehdr>() as u64);
        let mut ehdr: Elf64_Ehdr = read_struct(ehdr_bytes.ok_or(ImageError::MalformedHeaders)?);
        ehdr.e_phoff = self.file_offset;
        ehdr.e_phnum =
            u16::try_from(self.headers.len()).map_err(|_| ImageError::HeaderRoomExhausted)?;

        let previous_size = table_size(self.previous_count);
        let new_size = table_size(self.capacity);
        let is_in_file = bytes_at(elf, self.previous_file_offset, previous_size).is_some()
            && bytes_at(elf, self.file_offset, new_size).is_some()
            && self.front.is_none_or(|front| front.is_in_file(elf, &ehdr));
        if !is_in_file {
            return Err(ImageError::MalformedHeaders);
        }
        // Once: a second call finds the path where this one puts it.
        if let Some(front) = self.front.take() {
            front.move_path(elf, &ehdr);
            for header in &mut self.headers {
                *header = front.resolve(*header);
            }
        }
        elf[self.previous_file_offset as usize..][..previous_size as usize].fill(0);
        let table = &mut elf[self.file_offset as usize..][..new_size as usize];
        table.fill(0);
        let entries = table.as_chunks_mut::<PROGRAM_HEADER_SIZE>().0.iter_mut();
        for (entry, header) in entries.zip(&self.headers) {
            write_struct(entry, &self.resolve_table_segment(*header));
        }
        write_struct(elf, &ehdr);
        (self.previous_file_offset, self.previous_count) = (self.file_offset, self.headers.len());
        Ok(())
    }

    /// `sections` as they are once `write` has moved the path of the loader. For a caller that writes them afterwards.
    pub(crate) fn resolve_sections(&self, sections: &mut [Elf64_Shdr]) {
        let Some((front, path)) = self.front.and_then(|front| Some((front, front.path?))) else {
            return;
        };
        if let Some(section) = path.section.and_then(|index| sections.get_mut(index)) {
            *section = path.resolve_section(front.address, *section);
        }
    }

    fn resolve_table_segment(&self, header: Elf64_Phdr) -> Elf64_Phdr {
        if header.p_type != PT_PHDR {
            return header;
        }
        let size = table_size(self.headers.len());
        Elf64_Phdr {
            p_offset: self.file_offset,
            p_vaddr: self.address.unwrap_or(header.p_vaddr),
            p_paddr: self.address.unwrap_or(header.p_paddr),
            p_filesz: size,
            p_memsz: size,
            ..header
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::align_up;
    use crate::elf::{
        EM_AARCH64, EM_X86_64, SHF_ALLOC, SHF_EXECINSTR, SHF_WRITE, SHT_NOBITS, SHT_PROGBITS,
        SHT_STRTAB,
    };
    use crate::image::Architecture;
    use crate::macho_types::MH_MAGIC_64;

    pub(crate) const BASE_ADDRESS: u64 = 0x20_0000;
    pub(crate) const EHDR_SIZE: u64 = size_of::<Elf64_Ehdr>() as u64;
    pub(crate) const PHDR_SIZE: u64 = PROGRAM_HEADER_SIZE as u64;
    const SHDR_SIZE: usize = size_of::<Elf64_Shdr>();
    pub(crate) const TOY_SEGMENT_COUNT: u64 = 7;
    const NOTE_INDEX: usize = 1;
    const READ_ONLY_INDEX: usize = 2;
    pub(crate) const TEXT_INDEX: usize = 3;
    pub(crate) const DATA_INDEX: usize = 4;
    pub(crate) const DYNAMIC_INDEX: usize = 5;
    pub(crate) const STACK_INDEX: usize = 6;
    pub(crate) const NOTES_OFFSET: u64 = EHDR_SIZE + TOY_SEGMENT_COUNT * PHDR_SIZE;
    pub(crate) const NOTE_HEADER_SIZE: u64 = 16;
    pub(crate) const ROOM_OFFSET: u64 = NOTES_OFFSET + NOTE_HEADER_SIZE;
    const ROOM_SIZE: u32 = 3584;
    pub(crate) const ROOM_CAPACITY: usize = 64;
    pub(crate) const BUILD_ID_NOTE_SIZE: u64 = NOTE_HEADER_SIZE + 20;
    pub(crate) const RODATA_OFFSET: u64 = 0x1100;
    const ET_EXEC: u16 = 2;
    pub(crate) const PT_DYNAMIC: u32 = 2;
    const PT_GNU_STACK: u32 = 0x6474_e551;
    const PF_X: u32 = 1;
    const PF_R: u32 = 4;
    const SHT_DYNAMIC: u32 = 6;
    const SHT_NOTE: u32 = 7;
    const NT_GNU_BUILD_ID: u32 = 3;

    // The top byte of the product differs from page to page, so a shift by whole pages shows.
    pub(crate) fn toy_byte(address: u64) -> u8 {
        (address.wrapping_mul(0x9e37_79b9_7f4a_7c15) >> 56) as u8
    }

    fn create_null_section_header() -> Elf64_Shdr {
        read_struct(&[0u8; SHDR_SIZE])
    }

    fn create_note_header(name: &[u8], note_type: u32, descriptor_size: u32) -> [u8; 16] {
        let mut header = [0; 16];
        header[..4].copy_from_slice(&(name.len() as u32).to_le_bytes());
        header[4..8].copy_from_slice(&descriptor_size.to_le_bytes());
        header[8..12].copy_from_slice(&note_type.to_le_bytes());
        header[12..].copy_from_slice(name);
        header
    }

    fn create_room_note_header(descriptor_size: u32) -> [u8; 16] {
        create_note_header(ROOM_NOTE_NAME, NT_BUN_PROGRAM_HEADER_ROOM, descriptor_size)
    }

    fn create_segment(
        p_type: u32,
        p_flags: u32,
        p_align: u64,
        first: &Elf64_Shdr,
        last: &Elf64_Shdr,
    ) -> Elf64_Phdr {
        let last_file_size = if last.sh_type == SHT_NOBITS {
            0
        } else {
            last.sh_size
        };
        Elf64_Phdr {
            p_type,
            p_flags,
            p_offset: first.sh_offset,
            p_vaddr: first.sh_addr,
            p_paddr: first.sh_addr,
            p_filesz: last.sh_offset + last_file_size - first.sh_offset,
            p_memsz: last.sh_addr + last.sh_size - first.sh_addr,
            p_align,
        }
    }

    struct ToyBuilder {
        page_size: u64,
        bytes: Vec<u8>,
        address: u64,
        section_names: Vec<u8>,
        sections: Vec<Elf64_Shdr>,
    }

    impl ToyBuilder {
        fn append_pattern(&mut self, size: u64) {
            let addresses = self.address..self.address + size;
            self.bytes.extend(addresses.map(toy_byte));
            self.address += size;
        }

        fn start_segment(&mut self) {
            let page_offset = self.bytes.len() as u64 % self.page_size;
            self.address = align_up(self.address, self.page_size) + page_offset;
        }

        fn add_section(&mut self, name: &str, kind: u32, flags: u64, size: u64) -> Elf64_Shdr {
            let is_allocated = flags & SHF_ALLOC != 0;
            let header = Elf64_Shdr {
                sh_name: self.section_names.len() as u32,
                sh_type: kind,
                sh_flags: flags,
                sh_addr: if is_allocated { self.address } else { 0 },
                sh_offset: self.bytes.len() as u64,
                sh_size: size,
                sh_addralign: 1,
                ..create_null_section_header()
            };
            self.section_names.extend_from_slice(name.as_bytes());
            self.section_names.push(0);
            self.sections.push(header);
            if kind == SHT_NOBITS {
                self.address += size;
            } else {
                self.append_pattern(size);
            }
            header
        }

        fn finish(mut self, e_machine: u16, e_entry: u64, segments: &[Elf64_Phdr]) -> Vec<u8> {
            let names_size = (self.section_names.len() + ".shstrtab\0".len()) as u64;
            let names = self.add_section(".shstrtab", SHT_STRTAB, 0, names_size);
            write_bytes(&mut self.bytes, names.sh_offset, &self.section_names);

            let e_shoff = align_up(self.bytes.len() as u64, 8);
            let file_size = e_shoff as usize + self.sections.len() * SHDR_SIZE;
            self.bytes.resize(file_size, 0);
            let entries = self.bytes[e_shoff as usize..]
                .as_chunks_mut::<SHDR_SIZE>()
                .0
                .iter_mut();
            for (entry, section) in entries.zip(&self.sections) {
                write_struct(entry, section);
            }
            let entries = self.bytes[EHDR_SIZE as usize..]
                .as_chunks_mut::<PROGRAM_HEADER_SIZE>()
                .0
                .iter_mut();
            for (entry, segment) in entries.zip(segments) {
                write_struct(entry, segment);
            }
            let ehdr = Elf64_Ehdr {
                e_ident: *b"\x7fELF\x02\x01\x01\0\0\0\0\0\0\0\0\0",
                e_type: ET_EXEC,
                e_machine,
                e_version: 1,
                e_entry,
                e_phoff: EHDR_SIZE,
                e_shoff,
                e_flags: 0,
                e_ehsize: EHDR_SIZE as u16,
                e_phentsize: PHDR_SIZE as u16,
                e_phnum: segments.len() as u16,
                e_shentsize: SHDR_SIZE as u16,
                e_shnum: self.sections.len() as u16,
                e_shstrndx: self.sections.len() as u16 - 1,
            };
            write_struct(&mut self.bytes, &ehdr);
            self.bytes
        }
    }

    pub(crate) fn toy_elf(architecture: Architecture, has_room: bool) -> Vec<u8> {
        let (e_machine, page_size) = match architecture {
            Architecture::X86_64 => (EM_X86_64, 0x1000),
            Architecture::Aarch64 => (EM_AARCH64, 0x1_0000),
        };
        let mut toy = ToyBuilder {
            page_size,
            bytes: Vec::new(),
            address: BASE_ADDRESS,
            section_names: vec![0],
            sections: vec![create_null_section_header()],
        };
        let executable = SHF_ALLOC | SHF_EXECINSTR;
        let writable = SHF_ALLOC | SHF_WRITE;
        let room_note_size = NOTE_HEADER_SIZE + u64::from(ROOM_SIZE);

        toy.append_pattern(NOTES_OFFSET);
        let room_note =
            has_room.then(|| toy.add_section(".note.bun", SHT_NOTE, SHF_ALLOC, room_note_size));
        let build_id_name = ".note.gnu.build-id";
        let build_id_note = toy.add_section(build_id_name, SHT_NOTE, SHF_ALLOC, BUILD_ID_NOTE_SIZE);
        toy.append_pattern(RODATA_OFFSET - toy.bytes.len() as u64);
        toy.add_section(".rodata", SHT_PROGBITS, SHF_ALLOC, 8 * page_size);
        toy.add_section(".bun_builtins", SHT_PROGBITS, SHF_ALLOC, 0x300);
        toy.add_section(".bun_trim", SHT_PROGBITS, SHF_ALLOC, 0x1000);
        let features = toy.add_section(".bun_features", SHT_PROGBITS, SHF_ALLOC, 0x400);
        toy.start_segment();
        let text = toy.add_section(".text", SHT_PROGBITS, executable, 8 * page_size);
        toy.start_segment();
        let dynamic = toy.add_section(".dynamic", SHT_DYNAMIC, writable, 0x100);
        toy.add_section(".data", SHT_PROGBITS, writable, 2 * page_size);
        let payload = toy.add_section(".bun", SHT_PROGBITS, writable, 16);
        let bss = toy.add_section(".bss", SHT_NOBITS, writable, 2 * page_size);
        toy.add_section(".comment", SHT_PROGBITS, 0, 0x20);

        if let Some(note) = room_note {
            let header = create_room_note_header(ROOM_SIZE);
            write_bytes(&mut toy.bytes, note.sh_offset, &header);
        }
        let build_id_header = create_note_header(b"GNU\0", NT_GNU_BUILD_ID, 20);
        write_bytes(&mut toy.bytes, build_id_note.sh_offset, &build_id_header);
        write_bytes(&mut toy.bytes, payload.sh_offset, &[0; 16]);

        let file_start = Elf64_Shdr {
            sh_addr: BASE_ADDRESS,
            ..create_null_section_header()
        };
        let table = Elf64_Shdr {
            sh_addr: BASE_ADDRESS + EHDR_SIZE,
            sh_offset: EHDR_SIZE,
            sh_size: TOY_SEGMENT_COUNT * PHDR_SIZE,
            ..create_null_section_header()
        };
        let first_note = room_note.unwrap_or(build_id_note);
        let note_alignment = if has_room { 8 } else { 4 };
        let segments = [
            create_segment(PT_PHDR, PF_R, 8, &table, &table),
            create_segment(PT_NOTE, PF_R, note_alignment, &first_note, &build_id_note),
            create_segment(PT_LOAD, PF_R, page_size, &file_start, &features),
            create_segment(PT_LOAD, PF_R | PF_X, page_size, &text, &text),
            create_segment(PT_LOAD, PF_R | PF_W, page_size, &dynamic, &bss),
            create_segment(PT_DYNAMIC, PF_R | PF_W, 8, &dynamic, &dynamic),
            Elf64_Phdr {
                p_type: PT_GNU_STACK,
                p_flags: PF_R | PF_W,
                ..Elf64_Phdr::ZEROED
            },
        ];
        toy.finish(e_machine, text.sh_addr, &segments)
    }

    /// How `patchelf --set-interpreter` lays out its segment in front of the file.
    #[derive(Copy, Clone, Debug)]
    pub(crate) enum SegmentInFront {
        /// patchelf 0.15: one page, and a segment for all of it.
        WholePage,
        /// patchelf 0.18: two pages, a segment that ends behind the path, and the first segment of the linker begins at its notes.
        TableAndPath,
        /// patchelf 0.19: the same in one page.
        TableAndPathInOnePage,
    }

    impl SegmentInFront {
        pub(crate) const ALL: [SegmentInFront; 3] = [
            SegmentInFront::WholePage,
            SegmentInFront::TableAndPath,
            SegmentInFront::TableAndPathInOnePage,
        ];
    }

    /// The segments of the toy, the segment in front, and the path of the loader.
    pub(crate) const FRONT_SEGMENT_COUNT: u64 = TOY_SEGMENT_COUNT + 2;
    pub(crate) const FRONT_TABLE_END: u64 = EHDR_SIZE + FRONT_SEGMENT_COUNT * PHDR_SIZE;
    pub(crate) const LOADER_PATH: &[u8] =
        b"/nix/store/0123456789abcdfghijklmnpqrsvwxyz-glibc-2.40-66/lib/ld-linux-x86-64.so.2\0";
    /// Where the table leaves that path when it grows in place, and how many headers it holds then.
    pub(crate) const PATH_OFFSET_IN_PLACE: u64 = (FRONT_SIZE - LOADER_PATH.len() as u64) & !7;
    pub(crate) const CAPACITY_IN_PLACE: usize =
        ((PATH_OFFSET_IN_PLACE - EHDR_SIZE) / PHDR_SIZE) as usize;

    /// The toy after `patchelf --set-interpreter`, and by how many bytes its contents moved.
    pub(crate) fn with_segment_in_front(original: &[u8], shape: SegmentInFront) -> (Vec<u8>, u64) {
        with_path_in_front(original, shape, LOADER_PATH)
    }

    pub(crate) fn with_path_in_front(
        original: &[u8],
        shape: SegmentInFront,
        path: &[u8],
    ) -> (Vec<u8>, u64) {
        let ehdr = read_ehdr(original);
        let mut segments = read_table(original).headers;
        let first_load = segments
            .iter()
            .position(|segment| segment.p_type == PT_LOAD)
            .unwrap();
        let page_size = segments[first_load].p_align;
        let path_offset = EHDR_SIZE + table_size(segments.len() + 2);
        let path_size = path.len() as u64;
        let (shift, front_size, skipped) = match shape {
            SegmentInFront::WholePage => (page_size, page_size, 0),
            SegmentInFront::TableAndPath => (2 * page_size, path_offset + path_size, NOTES_OFFSET),
            SegmentInFront::TableAndPathInOnePage => {
                (page_size, path_offset + path_size, NOTES_OFFSET)
            }
        };
        for segment in &mut segments {
            segment.p_offset += shift;
        }
        let first = &mut segments[first_load];
        let front_address = first.p_vaddr - shift;
        first.p_offset += skipped;
        first.p_vaddr += skipped;
        first.p_paddr += skipped;
        first.p_filesz -= skipped;
        first.p_memsz -= skipped;
        let front = Elf64_Phdr {
            p_type: PT_LOAD,
            p_flags: PF_R | PF_W,
            p_offset: 0,
            p_vaddr: front_address,
            p_paddr: front_address,
            p_filesz: front_size,
            p_memsz: front_size,
            p_align: page_size,
        };
        let path_segment = Elf64_Phdr {
            p_type: PT_INTERP,
            p_flags: PF_R,
            p_offset: path_offset,
            p_vaddr: front_address + path_offset,
            p_paddr: front_address + path_offset,
            p_filesz: path_size,
            p_memsz: path_size,
            p_align: 1,
        };
        segments.splice(first_load..first_load, [front, path_segment]);
        for segment in &mut segments {
            if segment.p_type == PT_PHDR {
                segment.p_offset = EHDR_SIZE;
                segment.p_vaddr = front_address + EHDR_SIZE;
                segment.p_paddr = front_address + EHDR_SIZE;
                segment.p_filesz = path_offset - EHDR_SIZE;
                segment.p_memsz = path_offset - EHDR_SIZE;
            }
        }

        let mut elf = vec![0; shift as usize];
        elf.extend_from_slice(original);
        let entries = elf[EHDR_SIZE as usize..path_offset as usize]
            .as_chunks_mut::<PROGRAM_HEADER_SIZE>()
            .0
            .iter_mut();
        for (entry, segment) in entries.zip(&segments) {
            write_struct(entry, segment);
        }
        write_bytes(&mut elf, path_offset, path);
        let e_shoff = ehdr.e_shoff + shift;
        let entries = elf[e_shoff as usize..]
            .as_chunks_mut::<SHDR_SIZE>()
            .0
            .iter_mut();
        for entry in entries.skip(1) {
            let mut section: Elf64_Shdr = read_struct(entry);
            section.sh_offset += shift;
            write_struct(entry, &section);
        }
        // patchelf moves `.interp` with the path. The toy has no such section: this one has no name.
        let path_section = Elf64_Shdr {
            sh_type: SHT_PROGBITS,
            sh_flags: SHF_ALLOC,
            sh_addr: front_address + path_offset,
            sh_offset: path_offset,
            sh_size: path_size,
            sh_addralign: 1,
            ..create_null_section_header()
        };
        elf.extend_from_slice(&[0; SHDR_SIZE]);
        write_struct(&mut elf[original.len() + shift as usize..], &path_section);
        let moved_header = Elf64_Ehdr {
            e_phoff: EHDR_SIZE,
            e_phnum: segments.len() as u16,
            e_shoff,
            e_shnum: ehdr.e_shnum + 1,
            ..ehdr
        };
        write_struct(&mut elf, &moved_header);
        (elf, shift)
    }

    pub(crate) fn path_section(elf: &[u8]) -> Elf64_Shdr {
        let ehdr = read_ehdr(elf);
        let last = ehdr.e_shoff as usize + (usize::from(ehdr.e_shnum) - 1) * SHDR_SIZE;
        read_struct(&elf[last..])
    }

    fn toy() -> Vec<u8> {
        toy_elf(Architecture::X86_64, true)
    }

    pub(crate) fn edited(original: &[u8], edit: impl FnOnce(&mut Vec<u8>)) -> Vec<u8> {
        let mut elf = original.to_vec();
        edit(&mut elf);
        elf
    }

    fn write_bytes(elf: &mut [u8], offset: u64, bytes: &[u8]) {
        elf[offset as usize..][..bytes.len()].copy_from_slice(bytes);
    }

    pub(crate) fn edit_header(elf: &mut [u8], edit: impl FnOnce(&mut Elf64_Ehdr)) {
        let mut ehdr = read_ehdr(elf);
        edit(&mut ehdr);
        write_struct(elf, &ehdr);
    }

    pub(crate) fn edit_segment(elf: &mut [u8], index: usize, edit: impl FnOnce(&mut Elf64_Phdr)) {
        let offset = read_ehdr(elf).e_phoff as usize + index * PROGRAM_HEADER_SIZE;
        let mut segment: Elf64_Phdr = read_struct(&elf[offset..]);
        edit(&mut segment);
        write_struct(&mut elf[offset..], &segment);
    }

    fn read_table(elf: &[u8]) -> ProgramHeaderTable {
        ProgramHeaderTable::read(elf, &read_header(elf).unwrap()).unwrap()
    }

    pub(crate) fn segments_of_type(elf: &[u8], p_type: u32) -> Vec<Elf64_Phdr> {
        let mut segments = read_table(elf).headers;
        segments.retain(|segment| segment.p_type == p_type);
        segments
    }

    pub(crate) fn is_zero_at(elf: &[u8], offset: u64, size: u64) -> bool {
        let bytes = bytes_at(elf, offset, size).unwrap();
        bytes.iter().all(|byte| *byte == 0)
    }

    #[test]
    fn malformed_headers_are_errors() {
        let edits: [fn(&mut Elf64_Ehdr); 9] = [
            |ehdr| ehdr.e_phnum = 0xfffe,
            |ehdr| ehdr.e_phnum = PN_XNUM,
            |ehdr| ehdr.e_phentsize = 32,
            |ehdr| ehdr.e_phoff = u64::MAX - 8,
            |ehdr| ehdr.e_shentsize = 40,
            |ehdr| ehdr.e_shnum = 0xff00,
            |ehdr| ehdr.e_shnum = 0,
            |ehdr| ehdr.e_shoff += 8,
            |ehdr| ehdr.e_shoff = u64::MAX - 8,
        ];
        for edit in edits {
            let elf = edited(&toy(), |elf| edit_header(elf, edit));
            assert_eq!(read_header(&elf).err(), Some(ImageError::MalformedHeaders));
        }
    }

    #[test]
    fn other_files_are_not_recognized() {
        let toy = toy();
        let mut macho = vec![0; 4096];
        macho[..4].copy_from_slice(&MH_MAGIC_64.to_le_bytes());
        let files = [
            toy[..63].to_vec(),
            macho,
            edited(&toy, |elf| elf[4] = 1),
            edited(&toy, |elf| elf[5] = 2),
        ];
        for file in &files {
            let error = read_header(file).err();
            assert_eq!(error, Some(ImageError::UnrecognizedExecutable));
            assert_eq!(find_reserved_segment(file), None);
        }
        assert_eq!(find_reserved_segment(&toy), None);
    }

    fn misalign_room(elf: &mut Vec<u8>) {
        let header = create_room_note_header(ROOM_SIZE - 4);
        write_bytes(elf, NOTES_OFFSET + 4, &header);
        edit_segment(elf, NOTE_INDEX, |segment| {
            segment.p_offset += 4;
            segment.p_filesz -= 4;
            segment.p_align = 4;
        });
    }

    fn move_room_past_first_page(elf: &mut Vec<u8>) {
        elf[EI_OSABI] = ELFOSABI_FREEBSD;
        let header = create_room_note_header(ROOM_SIZE);
        write_bytes(elf, MAX_TABLE_END_OFFSET, &header);
        edit_segment(elf, NOTE_INDEX, |segment| {
            segment.p_offset = MAX_TABLE_END_OFFSET;
            segment.p_filesz = NOTE_HEADER_SIZE + u64::from(ROOM_SIZE);
        });
    }

    #[test]
    fn unusable_room_is_ignored() {
        let toy = toy();
        let with_note =
            |header: [u8; 16]| edited(&toy, |elf| write_bytes(elf, NOTES_OFFSET, &header));
        let with_segment = |index: usize, edit: fn(&mut Elf64_Phdr)| {
            edited(&toy, |elf| edit_segment(elf, index, edit))
        };
        let room_type = NT_BUN_PROGRAM_HEADER_ROOM;
        let mut oversized_name = create_room_note_header(ROOM_SIZE);
        oversized_name[..4].fill(0xff);
        let unusable = [
            with_note(create_room_note_header(PHDR_SIZE as u32)),
            with_note(create_room_note_header(u32::MAX)),
            with_note(create_note_header(ROOM_NOTE_NAME, room_type + 1, ROOM_SIZE)),
            with_note(create_note_header(b"GNU\0", room_type, ROOM_SIZE)),
            with_note(oversized_name),
            edited(&toy, misalign_room),
            edited(&toy, move_room_past_first_page),
            with_segment(NOTE_INDEX, |segment| segment.p_offset = u64::MAX),
            with_segment(READ_ONLY_INDEX, |segment| segment.p_filesz = ROOM_OFFSET),
            with_segment(READ_ONLY_INDEX, |segment| {
                segment.p_filesz = ROOM_OFFSET + PHDR_SIZE
            }),
            with_segment(READ_ONLY_INDEX, |segment| {
                segment.p_vaddr = u64::MAX - ROOM_OFFSET + 1
            }),
        ];
        for elf in &unusable {
            let table = read_table(elf);
            assert_eq!(table.capacity(), TOY_SEGMENT_COUNT as usize);
            assert_eq!(table.end_file_offset(), NOTES_OFFSET);
        }
    }

    fn table_segment(elf: &[u8]) -> Elf64_Phdr {
        segments_of_type(elf, PT_PHDR)[0]
    }

    fn for_each_front(check: impl Fn(Vec<u8>, u64, &str)) {
        for architecture in [Architecture::X86_64, Architecture::Aarch64] {
            for shape in SegmentInFront::ALL {
                let (elf, shift) = with_segment_in_front(&toy_elf(architecture, true), shape);
                check(elf, shift, &format!("{architecture:?} {shape:?}"));
            }
        }
    }

    fn assert_stays(elf: &[u8]) {
        let table = read_table(elf);
        let ehdr = read_ehdr(elf);
        let count = u64::from(ehdr.e_phnum);
        assert_eq!(table.capacity() as u64, count);
        assert_eq!(table.end_file_offset(), ehdr.e_phoff + count * PHDR_SIZE);
    }

    /// The table as `write` leaves it, and twice as well.
    fn write_table(elf: &mut [u8]) {
        let mut table = read_table(elf);
        table.write(elf).unwrap();
        let written = elf.to_vec();
        table.write(elf).unwrap();
        assert!(elf == written);
        read_table(elf).write(elf).unwrap();
        assert!(elf == written);
    }

    #[test]
    fn table_grows_in_place_in_a_free_segment_in_front() {
        for_each_front(|mut elf, shift, shape| {
            let original = elf.clone();
            let count = FRONT_SEGMENT_COUNT as usize;
            let front_address = BASE_ADDRESS - shift;
            let table = read_table(&elf);
            assert_eq!(table.capacity(), CAPACITY_IN_PLACE, "{shape}");
            assert_eq!(
                table.end_file_offset(),
                EHDR_SIZE + table_size(CAPACITY_IN_PLACE)
            );
            write_table(&mut elf);

            assert_eq!(read_ehdr(&elf).e_phoff, EHDR_SIZE);
            let table_segment = table_segment(&elf);
            assert_eq!(table_segment.p_offset, EHDR_SIZE);
            assert_eq!(table_segment.p_vaddr, front_address + EHDR_SIZE);
            assert_eq!(table_segment.p_filesz, table_size(count));
            // The path lies at the end of the first 4096 bytes, and its segment and its section say so.
            let path = segments_of_type(&elf, PT_INTERP)[0];
            let section = path_section(&elf);
            assert_eq!(path.p_offset, PATH_OFFSET_IN_PLACE, "{shape}");
            assert_eq!(path.p_vaddr, front_address + PATH_OFFSET_IN_PLACE);
            assert_eq!(path.p_paddr, path.p_vaddr);
            assert_eq!(
                bytes_at(&elf, path.p_offset, path.p_filesz),
                Some(LOADER_PATH)
            );
            assert_eq!(
                (section.sh_offset, section.sh_addr, section.sh_size),
                (path.p_offset, path.p_vaddr, path.p_filesz)
            );
            let unused = PATH_OFFSET_IN_PLACE - FRONT_TABLE_END;
            assert!(is_zero_at(&elf, FRONT_TABLE_END, unused));
            let path_end = PATH_OFFSET_IN_PLACE + LOADER_PATH.len() as u64;
            assert!(is_zero_at(&elf, path_end, FRONT_SIZE - path_end));
            // The segment in front maps all that the table can grow to, and the path.
            let front = segments_of_type(&elf, PT_LOAD)[0];
            let front_before = segments_of_type(&original, PT_LOAD)[0];
            assert_eq!((front.p_offset, front.p_vaddr), (0, front_address));
            assert_eq!(front.p_filesz, front_before.p_filesz.max(FRONT_SIZE));
            assert_eq!(front.p_memsz, front.p_filesz);
            let behind_front = FRONT_SIZE as usize..elf.len() - SHDR_SIZE;
            assert!(elf[behind_front.clone()] == original[behind_front]);
            assert_eq!(read_table(&elf).capacity(), CAPACITY_IN_PLACE, "{shape}");

            let mut full = read_table(&elf);
            full.headers.resize(CAPACITY_IN_PLACE, Elf64_Phdr::ZEROED);
            full.write(&mut elf).unwrap();
            assert_eq!(read_table(&elf).headers.len(), CAPACITY_IN_PLACE);
            assert_eq!(
                bytes_at(&elf, path.p_offset, path.p_filesz),
                Some(LOADER_PATH)
            );
            full.headers.push(Elf64_Phdr::ZEROED);
            let before = elf.clone();
            assert_eq!(full.write(&mut elf), Err(ImageError::HeaderRoomExhausted));
            assert!(elf == before);
        });
    }

    #[test]
    fn table_in_place_grows_when_the_path_gets_shorter() {
        for_each_front(|mut elf, _, shape| {
            write_table(&mut elf);
            // `normalize_interpreter` writes a shorter path where the longer one was.
            let shorter = b"/lib64/ld-linux-x86-64.so.2\0";
            let removed = (LOADER_PATH.len() - shorter.len()) as u64;
            let index = read_table(&elf)
                .headers
                .iter()
                .position(|segment| segment.p_type == PT_INTERP)
                .unwrap();
            write_bytes(&mut elf, PATH_OFFSET_IN_PLACE, &[0; LOADER_PATH.len()]);
            write_bytes(&mut elf, PATH_OFFSET_IN_PLACE, shorter);
            edit_segment(&mut elf, index, |path| {
                path.p_filesz -= removed;
                path.p_memsz -= removed;
            });

            let capacity = read_table(&elf).capacity();
            assert!(capacity > CAPACITY_IN_PLACE, "{shape}");
            write_table(&mut elf);
            let path = segments_of_type(&elf, PT_INTERP)[0];
            assert_eq!(
                bytes_at(&elf, path.p_offset, path.p_filesz),
                Some(&shorter[..])
            );
            assert_eq!(path_section(&elf).sh_offset, path.p_offset);
            assert_eq!(read_table(&elf).capacity(), capacity);
        });
    }

    fn edit_section(elf: &mut [u8], index: usize, edit: impl FnOnce(&mut Elf64_Shdr)) {
        let at = read_ehdr(elf).e_shoff as usize + index * SHDR_SIZE;
        let mut section: Elf64_Shdr = read_struct(&elf[at..]);
        edit(&mut section);
        write_struct(&mut elf[at..], &section);
    }

    // The indexes of `with_segment_in_front`: two segments lie before the first of the toy.
    const FRONT_INDEX: usize = READ_ONLY_INDEX;
    const PATH_INDEX: usize = READ_ONLY_INDEX + 1;
    const FIRST_OF_LINKER_INDEX: usize = READ_ONLY_INDEX + 2;
    const FRONT_STACK_INDEX: usize = STACK_INDEX + 2;
    const BEHIND_PATH: u64 = (FRONT_TABLE_END + LOADER_PATH.len() as u64 + 7) & !7;

    /// The table never leaves offset 64 for Bun's room behind the segment in front: a later patchelf writes what it
    /// makes longer into the free bytes of that segment, and then the table over it.
    #[test]
    fn table_stays_where_the_file_does_not_say_that_the_segment_in_front_is_free() {
        let comment_index = |elf: &[u8]| usize::from(read_ehdr(elf).e_shnum) - 3;
        let path_section_index = |elf: &[u8]| usize::from(read_ehdr(elf).e_shnum) - 1;
        let edits: [(&str, &dyn Fn(&mut Vec<u8>)); 12] = [
            // What `patchelf --set-rpath` makes longer lies behind the path, and a segment or a section names it.
            ("segment behind the path", &|elf| {
                edit_segment(elf, FRONT_STACK_INDEX, |segment| {
                    (segment.p_offset, segment.p_filesz) = (BEHIND_PATH, 8);
                })
            }),
            ("section behind the path", &|elf| {
                let index = comment_index(elf);
                edit_section(elf, index, |section| {
                    (section.sh_offset, section.sh_size) = (FRONT_SIZE - 16, 8);
                })
            }),
            // A second, shorter path: patchelf fills what the first one left, and nothing names that.
            ("bytes that nothing names", &|elf| {
                write_bytes(elf, BEHIND_PATH, b"ZZZZZZZZ")
            }),
            ("no section headers", &|elf| {
                edit_header(elf, |ehdr| (ehdr.e_shoff, ehdr.e_shnum) = (0, 0))
            }),
            ("table elsewhere", &|elf| {
                let table = EHDR_SIZE as usize..FRONT_TABLE_END as usize;
                elf.copy_within(table, FRONT_SIZE as usize - 1024);
                edit_header(elf, |ehdr| ehdr.e_phoff = FRONT_SIZE - 1024);
            }),
            // Linux before 5.18 finds the table by the first segment.
            ("another first segment", &|elf| {
                let at = |index: usize| EHDR_SIZE as usize + index * PROGRAM_HEADER_SIZE;
                let front: [u8; PROGRAM_HEADER_SIZE] =
                    *elf[at(FRONT_INDEX)..].first_chunk().unwrap();
                elf.copy_within(
                    at(FIRST_OF_LINKER_INDEX)..at(FIRST_OF_LINKER_INDEX + 1),
                    at(FRONT_INDEX),
                );
                elf[at(FIRST_OF_LINKER_INDEX)..][..PROGRAM_HEADER_SIZE].copy_from_slice(&front);
            }),
            ("second segment at the start of the file", &|elf| {
                let front = segments_of_type(elf, PT_LOAD)[0];
                edit_segment(elf, FRONT_STACK_INDEX, |segment| {
                    *segment = Elf64_Phdr {
                        p_filesz: 0,
                        p_memsz: 0,
                        ..front
                    }
                })
            }),
            ("path past the first 4096 bytes", &|elf| {
                edit_segment(elf, PATH_INDEX, |path| path.p_offset = FRONT_SIZE - 8)
            }),
            ("path of no end", &|elf| {
                edit_segment(elf, PATH_INDEX, |path| path.p_filesz = u64::MAX)
            }),
            ("path that wraps", &|elf| {
                edit_segment(elf, PATH_INDEX, |path| {
                    (path.p_offset, path.p_filesz) = (u64::MAX - 8, 64)
                })
            }),
            ("two paths", &|elf| {
                edit_segment(elf, FRONT_STACK_INDEX, |segment| {
                    (segment.p_type, segment.p_offset, segment.p_filesz) =
                        (PT_INTERP, FRONT_SIZE - 64, 8);
                })
            }),
            ("two sections for the path", &|elf| {
                let (from, to) = (path_section_index(elf), comment_index(elf));
                let at = |index: usize| read_ehdr(elf).e_shoff as usize + index * SHDR_SIZE;
                let (from, to) = (at(from), at(to));
                elf.copy_within(from..from + SHDR_SIZE, to);
            }),
        ];
        for (name, edit) in edits {
            for_each_front(|mut elf, _, shape| {
                edit(&mut elf);
                assert_stays(&elf);
                let before = elf.clone();
                write_table(&mut elf);
                assert_stays(&elf);
                // There `write` says in PT_PHDR where the table is.
                assert!(elf == before || name == "table elsewhere", "{name} {shape}");
                assert_eq!(read_ehdr(&elf).e_phoff, read_ehdr(&before).e_phoff);
            });
        }
    }

    #[test]
    fn table_stays_where_the_segment_in_front_cannot_hold_more() {
        for_each_front(|elf, _, _| {
            // A later segment would map the zeros that the segment in front grows over.
            let front = segments_of_type(&elf, PT_LOAD)[0];
            if front.p_memsz < FRONT_SIZE {
                let overlapping = edited(&elf, |elf| {
                    edit_segment(elf, FIRST_OF_LINKER_INDEX, |next| {
                        next.p_vaddr = front.p_vaddr + FRONT_SIZE - 8
                    })
                });
                assert_stays(&overlapping);
            }
            let at_the_end_of_addresses = edited(&elf, |elf| {
                edit_segment(elf, FRONT_INDEX, |front| front.p_vaddr = u64::MAX - 64)
            });
            assert_stays(&at_the_end_of_addresses);
            // A table that fills the first 4096 bytes, or more.
            for count in [72u16, 73, 200] {
                let mut many = elf.clone();
                let moved = many.len() as u64;
                many.resize(many.len() + usize::from(count) * PROGRAM_HEADER_SIZE, 0);
                many.copy_within(EHDR_SIZE as usize..FRONT_TABLE_END as usize, moved as usize);
                many.copy_within(moved as usize.., EHDR_SIZE as usize);
                edit_header(&mut many, |ehdr| ehdr.e_phnum = count);
                assert_eq!(read_table(&many).capacity(), usize::from(count));
            }
        });
        for architecture in [Architecture::X86_64, Architecture::Aarch64] {
            // A path that leaves no header free: the table is full, and the path goes to the end all the same.
            let path = vec![b'p'; (FRONT_SIZE - FRONT_TABLE_END - 8) as usize];
            let toy = toy_elf(architecture, true);
            let (mut full, _) = with_path_in_front(&toy, SegmentInFront::WholePage, &path);
            assert_stays(&full);
            write_table(&mut full);
            assert_stays(&full);
            let moved = segments_of_type(&full, PT_INTERP)[0];
            assert_eq!(
                bytes_at(&full, moved.p_offset, moved.p_filesz),
                Some(&path[..])
            );
        }
    }

    #[test]
    fn write_changes_nothing_in_a_file_that_is_too_short() {
        for_each_front(|elf, _, shape| {
            let mut table = read_table(&elf);
            assert_eq!(table.capacity(), CAPACITY_IN_PLACE);
            for length in [FRONT_SIZE as usize - 1, elf.len() - 1] {
                let mut shorter = elf[..length].to_vec();
                assert_eq!(
                    table.write(&mut shorter),
                    Err(ImageError::MalformedHeaders),
                    "{shape}"
                );
                assert!(shorter == elf[..length]);
            }
        });
    }

    #[test]
    fn freebsd_finds_the_table_in_the_segment_in_front() {
        for_each_front(|mut elf, _, shape| {
            elf[EI_OSABI] = ELFOSABI_FREEBSD;
            assert_eq!(read_table(&elf).capacity(), CAPACITY_IN_PLACE, "{shape}");
        });
    }

    #[test]
    fn room_capacity_ends_in_first_page_on_freebsd() {
        let compute_capacity_at = |offset: u64| {
            let size = u64::from(ROOM_SIZE);
            compute_room_capacity(FileExtent { offset, size }, ELFOSABI_FREEBSD)
        };
        assert_eq!(compute_capacity_at(ROOM_OFFSET), ROOM_CAPACITY);
        assert_eq!(compute_capacity_at(0x3a0), 56);
        assert_eq!(compute_capacity_at(MAX_TABLE_END_OFFSET - PHDR_SIZE), 1);
        assert_eq!(compute_capacity_at(MAX_TABLE_END_OFFSET - PHDR_SIZE + 8), 0);
        assert_eq!(compute_capacity_at(MAX_TABLE_END_OFFSET + 8), 0);

        let notes_size = RODATA_OFFSET - NOTES_OFFSET;
        let room_size = notes_size - NOTE_HEADER_SIZE;
        assert!(room_size / PHDR_SIZE > ROOM_CAPACITY as u64);
        let mut elf = toy();
        let header = create_room_note_header(room_size as u32);
        write_bytes(&mut elf, NOTES_OFFSET, &header);
        edit_segment(&mut elf, NOTE_INDEX, |segment| {
            segment.p_filesz = notes_size
        });
        assert_eq!(read_table(&elf).capacity() as u64, room_size / PHDR_SIZE);

        elf[EI_OSABI] = ELFOSABI_FREEBSD;
        let table = read_table(&elf);
        assert_eq!(table.capacity(), ROOM_CAPACITY);
        assert!(table.end_file_offset() <= MAX_TABLE_END_OFFSET);
    }

    #[test]
    fn room_capacity_is_one_page_on_linux() {
        let compute_capacity = |offset: u64, size: u64| {
            const ELFOSABI_NONE: u8 = 0;
            compute_room_capacity(FileExtent { offset, size }, ELFOSABI_NONE)
        };
        assert_eq!(compute_capacity(0x2f8, 73 * PHDR_SIZE), 73);
        assert_eq!(compute_capacity(0x2f8, 2 * MAX_TABLE_SIZE), 73);
        assert_eq!(compute_capacity(2 * MAX_TABLE_END_OFFSET, PHDR_SIZE), 1);
    }

    #[test]
    fn room_follows_another_note() {
        let mut elf = toy();
        let room_note_offset = ROOM_OFFSET + 8;
        let room_size = ROOM_SIZE - 8 - NOTE_HEADER_SIZE as u32;
        let other_type = NT_BUN_PROGRAM_HEADER_ROOM + 1;
        let other_note = create_note_header(ROOM_NOTE_NAME, other_type, 8);
        write_bytes(&mut elf, NOTES_OFFSET, &other_note);
        write_bytes(
            &mut elf,
            room_note_offset,
            &create_room_note_header(room_size),
        );

        let mut table = read_table(&elf);
        assert_eq!(table.capacity(), ROOM_CAPACITY - 1);
        table.write(&mut elf).unwrap();
        assert_eq!(read_ehdr(&elf).e_phoff, room_note_offset + NOTE_HEADER_SIZE);
    }

    #[test]
    fn insert_by_address_orders_loadable_headers() {
        let reserve = |p_vaddr: u64| Elf64_Phdr {
            p_type: PT_BUN_RESERVED,
            p_vaddr,
            ..Elf64_Phdr::ZEROED
        };
        let mut table = read_table(&toy());
        table.insert_by_address(reserve(u64::MAX));
        assert_eq!(table.headers[DATA_INDEX + 1].p_type, PT_BUN_RESERVED);

        table.headers.retain(|header| header.p_type != PT_LOAD);
        table.insert_by_address(reserve(0x1000));
        assert_eq!(table.headers[READ_ONLY_INDEX].p_vaddr, 0x1000);

        table
            .headers
            .retain(|header| header.p_type != PT_BUN_RESERVED);
        table.insert_by_address(reserve(0x1000));
        assert_eq!(table.headers.last().unwrap().p_type, PT_BUN_RESERVED);
    }

    #[test]
    fn write_moves_table_into_room() {
        let mut elf = toy();
        let mut table = read_table(&elf);
        assert_eq!(table.capacity(), ROOM_CAPACITY);
        table.write(&mut elf).unwrap();

        let ehdr = read_header(&elf).unwrap();
        let table_size = TOY_SEGMENT_COUNT * PHDR_SIZE;
        let unused_size = u64::from(ROOM_SIZE) - table_size;
        assert_eq!(ehdr.e_phoff, ROOM_OFFSET);
        assert_eq!(u64::from(ehdr.e_phnum), TOY_SEGMENT_COUNT);
        assert!(is_zero_at(&elf, EHDR_SIZE, table_size));
        assert!(is_zero_at(&elf, ROOM_OFFSET + table_size, unused_size));
        let note_header = create_room_note_header(ROOM_SIZE);
        assert_eq!(bytes_at(&elf, NOTES_OFFSET, 16), Some(&note_header[..]));

        table.headers.resize(ROOM_CAPACITY + 1, Elf64_Phdr::ZEROED);
        assert_eq!(table.write(&mut elf), Err(ImageError::HeaderRoomExhausted));
    }
}
