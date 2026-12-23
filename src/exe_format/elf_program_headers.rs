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
// Of a note whose name has four bytes.
const NOTE_HEADER_SIZE: u64 = 16;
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

/// Bytes behind the table that a segment names (the path of the loader, a note), and where they go so that the table can grow.
#[derive(Copy, Clone)]
struct Moved {
    from: u64,
    to: u64,
    size: u64,
}

impl Moved {
    fn is_segment(&self, header: &Elf64_Phdr) -> bool {
        matches!(header.p_type, PT_INTERP | PT_NOTE)
            && header.p_offset == self.from
            && header.p_filesz == self.size
    }

    /// A section may be longer than the path: `normalize_interpreter` shortens the segment alone.
    fn holds(&self, section: &Elf64_Shdr) -> bool {
        section.sh_offset == self.from
            || (section.sh_offset > self.from
                && section.sh_offset - self.from < self.size
                && section.sh_size <= self.size - (section.sh_offset - self.from))
    }
}

/// The note whose bytes are room for the table, and the part of it that the table leaves.
#[derive(Copy, Clone)]
struct RoomNote {
    from: FileExtent,
    to: FileExtent,
}

/// What `write` changes at the start of the file besides the table. The table is at offset 64 then, and what a tool
/// expects there stays true: GNU strip and objcopy write the table at offset 64 and refuse a note that holds it, and
/// patchelf writes over a table that lies elsewhere.
struct Front {
    /// Of the segment at the start of the file.
    address: u64,
    /// That segment maps this much at least.
    mapped_size: u64,
    /// From the end of the ELF header up to here every byte is the table's, moved, or free.
    end: u64,
    moved: Vec<Moved>,
    room: Option<RoomNote>,
}

fn has_file_bytes(section: &Elf64_Shdr) -> bool {
    !matches!(section.sh_type, SHT_NULL | SHT_NOBITS) && section.sh_size > 0
}

impl Front {
    fn is_segment(&self, header: &Elf64_Phdr) -> bool {
        header.p_type == PT_LOAD && header.p_offset == 0 && header.p_vaddr == self.address
    }

    fn is_room_segment(&self, header: &Elf64_Phdr) -> Option<RoomNote> {
        self.room
            .filter(|room| header.p_type == PT_NOTE && header.p_offset == room.from.offset)
    }

    /// `header` as `ProgramHeaderTable::write` leaves it.
    fn resolve(&self, header: Elf64_Phdr) -> Elf64_Phdr {
        let at = |offset: u64| Elf64_Phdr {
            p_offset: offset,
            p_vaddr: self.address.wrapping_add(offset),
            p_paddr: self.address.wrapping_add(offset),
            ..header
        };
        if self.is_segment(&header) {
            return Elf64_Phdr {
                p_filesz: header.p_filesz.max(self.mapped_size),
                p_memsz: header.p_memsz.max(self.mapped_size),
                ..header
            };
        }
        if let Some(moved) = self.moved.iter().find(|moved| moved.is_segment(&header)) {
            return at(moved.to);
        }
        if let Some(room) = self.is_room_segment(&header) {
            // Notes behind the room stay in the segment.
            let taken = room.from.size - room.to.size;
            return Elf64_Phdr {
                p_filesz: header.p_filesz.saturating_sub(taken),
                p_memsz: header.p_memsz.saturating_sub(taken),
                ..at(room.to.offset)
            };
        }
        header
    }

    /// `section` as `ProgramHeaderTable::write` leaves it.
    fn resolve_section(&self, section: Elf64_Shdr) -> Elf64_Shdr {
        if !has_file_bytes(&section) {
            return section;
        }
        let at = |offset: u64, size: u64| Elf64_Shdr {
            sh_addr: self.address.wrapping_add(offset),
            sh_offset: offset,
            sh_size: size,
            ..section
        };
        let is_room = |room: &RoomNote| {
            (section.sh_offset, section.sh_size) == (room.from.offset, room.from.size)
        };
        if let Some(room) = self.room.filter(is_room) {
            return at(room.to.offset, room.to.size);
        }
        match self.moved.iter().find(|moved| moved.holds(&section)) {
            Some(moved) if section.sh_offset == moved.from => at(moved.to, moved.size),
            Some(moved) => at(moved.to + (section.sh_offset - moved.from), section.sh_size),
            None => section,
        }
    }

    fn is_in_file(&self, elf: &[u8], ehdr: &Elf64_Ehdr) -> bool {
        let section_table_size = u64::from(ehdr.e_shnum) * SECTION_HEADER_SIZE as u64;
        bytes_at(elf, ehdr.e_shoff, section_table_size).is_some()
            && bytes_at(elf, 0, self.end).is_some()
    }

    /// Moves what lies behind the table, and says so in the section headers. `is_in_file` holds.
    fn move_bytes(&self, elf: &mut [u8], ehdr: &Elf64_Ehdr) {
        let bytes_of = |moved: &Moved| elf[moved.from as usize..][..moved.size as usize].to_vec();
        let moved_bytes: Vec<Vec<u8>> = self.moved.iter().map(bytes_of).collect();
        if !self.moved.is_empty() || self.room.is_some() {
            elf[EHDR_SIZE as usize..self.end as usize].fill(0);
        }
        for (moved, bytes) in self.moved.iter().zip(&moved_bytes) {
            elf[moved.to as usize..][..bytes.len()].copy_from_slice(bytes);
        }
        if let Some(room) = self.room {
            let header = NoteHeader {
                name_size: ROOM_NOTE_NAME.len() as u32,
                descriptor_size: (room.to.size - NOTE_HEADER_SIZE) as u32,
                note_type: NT_BUN_PROGRAM_HEADER_ROOM,
            };
            let note = &mut elf[room.to.offset as usize..][..NOTE_HEADER_SIZE as usize];
            let (header_bytes, name) = note.split_at_mut(size_of::<NoteHeader>());
            write_struct(header_bytes, &header);
            name.copy_from_slice(ROOM_NOTE_NAME);
        }
        let sections =
            &mut elf[ehdr.e_shoff as usize..][..usize::from(ehdr.e_shnum) * SECTION_HEADER_SIZE];
        for entry in sections.as_chunks_mut::<SECTION_HEADER_SIZE>().0 {
            let section = self.resolve_section(read_struct(entry));
            write_struct(entry, &section);
        }
    }
}

fn intersects(offset: u64, size: u64, window: &Range<u64>) -> bool {
    size > 0 && offset < window.end && offset.saturating_add(size) > window.start
}

fn is_inside(offset: u64, size: u64, window: &Range<u64>) -> bool {
    offset >= window.start && offset <= window.end && size <= window.end - offset
}

fn load_segments(headers: &[Elf64_Phdr]) -> impl Iterator<Item = Elf64_Phdr> {
    let loads = headers.iter().filter(|load| load.p_type == PT_LOAD);
    loads.copied()
}

fn read_sections<'a>(
    elf: &'a [u8],
    ehdr: &Elf64_Ehdr,
) -> Option<impl Iterator<Item = Elf64_Shdr> + use<'a>> {
    let section_table_size = u64::from(ehdr.e_shnum) * SECTION_HEADER_SIZE as u64;
    let sections = bytes_at(elf, ehdr.e_shoff, section_table_size)?;
    let entries = sections.as_chunks::<SECTION_HEADER_SIZE>().0.iter();
    Some(entries.map(|entry| read_struct::<Elf64_Shdr>(entry)))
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
        let is_path = header.p_type == PT_INTERP
            && is_inside(header.p_offset, header.p_filesz, &window)
            && path_segment.is_none();
        if !is_path {
            return None;
        }
        path_segment = Some(header);
    }
    // Without section headers nothing says that no section lies there.
    let section_table_size = u64::from(ehdr.e_shnum) * SECTION_HEADER_SIZE as u64;
    let sections = bytes_at(elf, ehdr.e_shoff, section_table_size).filter(|_| ehdr.e_shnum > 0)?;
    let mut has_path_section = false;
    for entry in sections.as_chunks::<SECTION_HEADER_SIZE>().0 {
        let section: Elf64_Shdr = read_struct(entry);
        let has_no_bytes = matches!(section.sh_type, SHT_NULL | SHT_NOBITS);
        if has_no_bytes || !intersects(section.sh_offset, section.sh_size, &window) {
            continue;
        }
        let names_path = path_segment.is_some_and(|path| {
            section.sh_offset == path.p_offset && section.sh_size <= window.end - path.p_offset
        });
        if !names_path || has_path_section {
            return None;
        }
        has_path_section = true;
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

    let path = path_segment.map(|path| Moved {
        from: path.p_offset,
        to: path
            .p_offset
            .max((FRONT_SIZE - path.p_filesz) & !(PATH_ALIGNMENT - 1)),
        size: path.p_filesz,
    });
    let front = Front {
        address: load.p_vaddr,
        mapped_size: FRONT_SIZE,
        end: FRONT_SIZE,
        moved: path
            .into_iter()
            .filter(|path| path.to != path.from)
            .collect(),
        room: None,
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

/// How many headers the table can have where it starts behind the ELF header.
fn max_header_count(os_abi: u8) -> u64 {
    let max_size = match os_abi {
        ELFOSABI_FREEBSD => MAX_TABLE_END_OFFSET - EHDR_SIZE,
        _ => MAX_TABLE_SIZE,
    };
    max_size / PROGRAM_HEADER_SIZE as u64
}

/// The table at offset 64, grown into the room. Bun links a note as room (`.note.bun`), and the linker puts the path of
/// the loader and its own notes between the table and that note: they go to the end of the room, and the note keeps the
/// bytes between them and the last header that the table can have. A file whose table an earlier Bun moved into the
/// note gets the same layout. `None` unless the file says of every byte between the table and the room what it is.
fn find_room(elf: &[u8], ehdr: &Elf64_Ehdr, headers: &[Elf64_Phdr]) -> Option<TableLocation> {
    let is_note = |segment: &&Elf64_Phdr| segment.p_type == PT_NOTE;
    let (note_segment, descriptor) = headers
        .iter()
        .filter(is_note)
        .find_map(|segment| Some((segment, find_room_descriptor(elf, segment)?)))?;
    let room =
        descriptor.offset.checked_sub(NOTE_HEADER_SIZE)?..descriptor.offset + descriptor.size;
    // The segment shrinks from its start, so the room is its first note.
    if room.start != note_segment.p_offset || !room.start.is_multiple_of(PROGRAM_HEADER_ALIGNMENT) {
        return None;
    }
    // Linux before 5.18 computes AT_PHDR as the first segment's p_vaddr - p_offset + e_phoff.
    let load = load_segments(headers).find(|load| load.p_offset == 0)?;
    if load.p_filesz < room.end || load.p_vaddr.checked_add(room.end).is_none() {
        return None;
    }
    let count = headers.len();
    let table = ehdr.e_phoff..ehdr.e_phoff + table_size(count);
    let is_at_start = table.start == EHDR_SIZE && table.end <= room.start;
    // An earlier Bun moved it into the room, and a tool can move it behind the room: `write` clears it there.
    let is_elsewhere =
        table.start >= descriptor.offset && (table.end <= room.end || table.start >= room.end);
    if !is_at_start && !is_elsewhere {
        return None;
    }
    let named = (if is_at_start { table.end } else { EHDR_SIZE })..room.start;
    let front = EHDR_SIZE..room.end;

    let mut moved: Vec<(Moved, u64)> = Vec::new();
    for header in headers {
        let is_known = core::ptr::eq(header, note_segment)
            || header.p_type == PT_PHDR
            || (header.p_type == PT_LOAD && header.p_offset == 0);
        if is_known || !intersects(header.p_offset, header.p_filesz, &front) {
            continue;
        }
        let is_named = matches!(header.p_type, PT_INTERP | PT_NOTE)
            && is_inside(header.p_offset, header.p_filesz, &named)
            && header.p_align.max(1).is_power_of_two();
        if !is_named {
            return None;
        }
        let piece = Moved {
            from: header.p_offset,
            to: header.p_offset,
            size: header.p_filesz,
        };
        let at = moved.partition_point(|(other, _)| other.from < piece.from);
        moved.insert(at, (piece, header.p_align.max(1)));
    }
    let overlap = |pair: &[(Moved, u64)]| pair[0].0.from + pair[0].0.size > pair[1].0.from;
    // Notes behind the room are not moved: nothing else can lie between them and the room.
    let has_notes_behind =
        note_segment.p_offset.checked_add(note_segment.p_filesz) != Some(room.end);
    if moved.windows(2).any(overlap) || (!moved.is_empty() && has_notes_behind) {
        return None;
    }
    // Bytes that no segment names are padding, or what is left of the table where the linker wrote it.
    let mut unnamed_start = named.start;
    let mut can_be_table = !is_at_start;
    let pieces_and_end = moved.iter().map(|(piece, _)| (piece.from, piece.size));
    for (from, size) in pieces_and_end.chain([(named.end, 0)]) {
        let unnamed = bytes_at(elf, unnamed_start, from - unnamed_start)?;
        if !can_be_table && unnamed.iter().any(|byte| *byte != 0) {
            return None;
        }
        can_be_table = false;
        unnamed_start = from + size;
    }
    let room_note = FileExtent {
        offset: room.start,
        size: room.end - room.start,
    };
    for section in read_sections(elf, ehdr)? {
        if !has_file_bytes(&section) || !intersects(section.sh_offset, section.sh_size, &front) {
            continue;
        }
        let is_room = (section.sh_offset, section.sh_size) == (room_note.offset, room_note.size);
        let is_moved = moved.iter().any(|(piece, _)| {
            piece.holds(&section) && is_inside(section.sh_offset, section.sh_size, &named)
        });
        if !is_room && !is_moved {
            return None;
        }
    }

    let mut pieces_start = room.end;
    for (piece, alignment) in moved.iter_mut().rev() {
        piece.to = pieces_start.checked_sub(piece.size)? & !(*alignment - 1);
        pieces_start = piece.to;
    }
    let note_end = match moved.is_empty() {
        true => room.end,
        false => pieces_start & !(PROGRAM_HEADER_ALIGNMENT - 1),
    };
    let free = note_end.checked_sub(EHDR_SIZE + NOTE_HEADER_SIZE)?;
    let capacity = (free / PROGRAM_HEADER_SIZE as u64).min(max_header_count(*elf.get(EI_OSABI)?));
    if capacity < count as u64 {
        return None;
    }
    let note_start = EHDR_SIZE + table_size(capacity as usize);
    let left = FileExtent {
        offset: note_start,
        size: note_end - note_start,
    };
    let is_as_written = moved.is_empty() && is_at_start && left.offset == room_note.offset;
    let front = Front {
        address: load.p_vaddr,
        mapped_size: 0,
        end: room.end,
        moved: moved.into_iter().map(|(piece, _)| piece).collect(),
        room: Some(RoomNote {
            from: room_note,
            to: left,
        }),
    };
    Some(TableLocation {
        file_offset: EHDR_SIZE,
        capacity: capacity as usize,
        address: load.p_vaddr.checked_add(EHDR_SIZE),
        front: (!is_as_written).then_some(front),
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
        let location = find_room(elf, ehdr, &headers)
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
            && self
                .front
                .as_ref()
                .is_none_or(|front| front.is_in_file(elf, &ehdr));
        if !is_in_file {
            return Err(ImageError::MalformedHeaders);
        }
        // Before bytes move: a table that an earlier Bun wrote lies where they go.
        elf[self.previous_file_offset as usize..][..previous_size as usize].fill(0);
        // Once: a second call finds everything where this one puts it.
        if let Some(front) = self.front.take() {
            front.move_bytes(elf, &ehdr);
            for header in &mut self.headers {
                *header = front.resolve(*header);
            }
        }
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

    /// `sections` as they are once `write` has moved what lies behind the table. For a caller that writes them afterwards.
    pub(crate) fn resolve_sections(&self, sections: &mut [Elf64_Shdr]) {
        let Some(front) = &self.front else {
            return;
        };
        for section in sections {
            *section = front.resolve_section(*section);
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
    pub(crate) const NOTE_HEADER_SIZE: u64 = super::NOTE_HEADER_SIZE;
    const ROOM_SIZE: u32 = 3840;
    const ROOM_END: u64 = NOTES_OFFSET + NOTE_HEADER_SIZE + ROOM_SIZE as u64;
    /// One page of headers, as Linux takes at most. The room has more bytes.
    pub(crate) const ROOM_CAPACITY: usize = 73;
    /// Where `write` leaves the note of the room: behind the last header that the table can have.
    pub(crate) const ROOM_NOTE_OFFSET: u64 = EHDR_SIZE + ROOM_CAPACITY as u64 * PHDR_SIZE;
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
            with_segment(READ_ONLY_INDEX, |segment| segment.p_filesz = NOTES_OFFSET),
            with_segment(READ_ONLY_INDEX, |segment| segment.p_filesz = ROOM_END - 1),
            with_segment(READ_ONLY_INDEX, |segment| {
                segment.p_vaddr = u64::MAX - ROOM_END + 1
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
    fn table_ends_in_first_page_on_freebsd() {
        assert!((ROOM_END - NOTE_HEADER_SIZE - EHDR_SIZE) / PHDR_SIZE > ROOM_CAPACITY as u64);
        let mut elf = toy();
        assert_eq!(read_table(&elf).capacity(), ROOM_CAPACITY);
        assert!(table_size(ROOM_CAPACITY + 1) > MAX_TABLE_SIZE);

        elf[EI_OSABI] = ELFOSABI_FREEBSD;
        let table = read_table(&elf);
        assert_eq!(table.capacity(), ROOM_CAPACITY - 1);
        assert!(table.end_file_offset() <= MAX_TABLE_END_OFFSET);
        write_table(&mut elf);
        assert_eq!(read_table(&elf).capacity(), ROOM_CAPACITY - 1);
    }

    #[test]
    fn room_behind_another_note_is_ignored() {
        let mut elf = toy();
        let room_note_offset = NOTES_OFFSET + NOTE_HEADER_SIZE + 8;
        let room_size = ROOM_SIZE - 8 - NOTE_HEADER_SIZE as u32;
        let other_type = NT_BUN_PROGRAM_HEADER_ROOM + 1;
        let other_note = create_note_header(ROOM_NOTE_NAME, other_type, 8);
        write_bytes(&mut elf, NOTES_OFFSET, &other_note);
        write_bytes(
            &mut elf,
            room_note_offset,
            &create_room_note_header(room_size),
        );
        assert_stays(&elf);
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

    fn room_note(elf: &[u8]) -> (Elf64_Phdr, FileExtent) {
        let notes = segments_of_type(elf, PT_NOTE);
        let found = notes
            .iter()
            .find_map(|segment| Some((*segment, find_room_descriptor(elf, segment)?)));
        found.unwrap()
    }

    fn section_at(elf: &[u8], offset: u64) -> Elf64_Shdr {
        let mut sections = read_sections(elf, &read_ehdr(elf)).unwrap();
        let found = sections.find(|section| has_file_bytes(section) && section.sh_offset == offset);
        found.unwrap()
    }

    /// What GNU strip and objcopy ask of the table: it starts behind the ELF header, and only PT_PHDR names its bytes.
    pub(crate) fn assert_table_at_start(elf: &[u8]) {
        let ehdr = read_ehdr(elf);
        assert_eq!(ehdr.e_phoff, EHDR_SIZE);
        let table = EHDR_SIZE..EHDR_SIZE + table_size(usize::from(ehdr.e_phnum));
        for segment in read_table(elf).headers {
            match segment.p_type {
                PT_PHDR => assert_eq!(
                    (segment.p_offset, segment.p_filesz),
                    (table.start, table.end - table.start)
                ),
                PT_LOAD | PT_NULL | PT_BUN_RESERVED => {}
                _ => assert!(!intersects(segment.p_offset, segment.p_filesz, &table)),
            }
        }
    }

    #[test]
    fn write_grows_table_into_room() {
        let original = toy();
        let mut elf = original.clone();
        let mut table = read_table(&elf);
        assert_eq!(table.capacity(), ROOM_CAPACITY);
        assert_eq!(table.end_file_offset(), ROOM_NOTE_OFFSET);
        table.headers.push(Elf64_Phdr::ZEROED);
        table.write(&mut elf).unwrap();

        let count = TOY_SEGMENT_COUNT + 1;
        assert_table_at_start(&elf);
        assert_eq!(u64::from(read_ehdr(&elf).e_phnum), count);
        assert_eq!(table_segment(&elf).p_vaddr, BASE_ADDRESS + EHDR_SIZE);
        let table_end = EHDR_SIZE + count * PHDR_SIZE;
        assert!(is_zero_at(&elf, table_end, ROOM_NOTE_OFFSET - table_end));
        // The note keeps what the table cannot take, and its segment and its section say so.
        let (segment, descriptor) = room_note(&elf);
        let left = ROOM_END - ROOM_NOTE_OFFSET;
        assert_eq!(segment.p_offset, ROOM_NOTE_OFFSET);
        assert_eq!(segment.p_vaddr, BASE_ADDRESS + ROOM_NOTE_OFFSET);
        assert_eq!(segment.p_filesz, left + BUILD_ID_NOTE_SIZE);
        assert_eq!(descriptor.offset, ROOM_NOTE_OFFSET + NOTE_HEADER_SIZE);
        assert_eq!(descriptor.size, left - NOTE_HEADER_SIZE);
        assert!(is_zero_at(&elf, descriptor.offset, descriptor.size));
        let section = section_at(&elf, ROOM_NOTE_OFFSET);
        assert_eq!((section.sh_addr, section.sh_size), (segment.p_vaddr, left));
        let behind_room = ROOM_END as usize..read_ehdr(&elf).e_shoff as usize;
        assert!(elf[behind_room.clone()] == original[behind_room]);

        let written = elf.clone();
        let mut again = read_table(&elf);
        assert_eq!(again.capacity(), ROOM_CAPACITY);
        again.write(&mut elf).unwrap();
        assert!(elf == written);
        again.headers.resize(ROOM_CAPACITY, Elf64_Phdr::ZEROED);
        again.write(&mut elf).unwrap();
        assert_table_at_start(&elf);
        assert_eq!(read_table(&elf).headers.len(), ROOM_CAPACITY);
        assert_eq!(room_note(&elf).0.p_offset, ROOM_NOTE_OFFSET);
        again.headers.push(Elf64_Phdr::ZEROED);
        let full = elf.clone();
        assert_eq!(again.write(&mut elf), Err(ImageError::HeaderRoomExhausted));
        assert!(elf == full);
    }

    /// What a linker puts between the table and the room.
    #[derive(Copy, Clone, Debug)]
    pub(crate) enum LinkedFront {
        /// glibc: the path of the loader and `.note.ABI-tag`.
        PathAndNote,
        /// musl: the path.
        Path,
        /// Android: the path and a longer note.
        PathAndLongNote,
    }

    impl LinkedFront {
        pub(crate) const ALL: [LinkedFront; 3] = [
            LinkedFront::PathAndNote,
            LinkedFront::Path,
            LinkedFront::PathAndLongNote,
        ];

        fn note_size(self) -> u64 {
            match self {
                LinkedFront::PathAndNote => 0x20,
                LinkedFront::Path => 0,
                LinkedFront::PathAndLongNote => 0x98,
            }
        }

        pub(crate) fn segment_count(self) -> u64 {
            TOY_SEGMENT_COUNT + 2 + u64::from(self.note_size() > 0)
        }

        fn path_offset(self) -> u64 {
            EHDR_SIZE + self.segment_count() * PHDR_SIZE
        }

        fn note_offset(self) -> u64 {
            align_up(self.path_offset() + LINKED_PATH.len() as u64, 4)
        }

        fn room_offset(self) -> u64 {
            align_up(self.note_offset() + self.note_size(), 8)
        }

        /// Where `write` leaves the note of the linker and the path: at the end of the room.
        fn moved_note_offset(self) -> u64 {
            (ROOM_END - self.note_size()) & !3
        }

        fn moved_path_offset(self) -> u64 {
            self.moved_note_offset() - LINKED_PATH.len() as u64
        }

        /// The toy has a smaller room than Bun, so the longer note costs a header.
        fn capacity(self) -> usize {
            let note_end = self.moved_path_offset() & !7;
            let free = note_end - NOTE_HEADER_SIZE - EHDR_SIZE;
            (free / PHDR_SIZE).min(ROOM_CAPACITY as u64) as usize
        }

        fn room_note_offset(self) -> u64 {
            EHDR_SIZE + table_size(self.capacity())
        }
    }

    pub(crate) const LINKED_PATH: &[u8] = b"/lib64/ld-linux-x86-64.so.2\0";

    /// The toy as a linker lays it out: the path of the loader and a note lie between the table and the room, and the
    /// room is a segment of its own.
    pub(crate) fn with_linked_front(original: &[u8], shape: LinkedFront) -> Vec<u8> {
        let mut elf = original.to_vec();
        let mut segments = read_table(original).headers;
        let (path_offset, note_offset) = (shape.path_offset(), shape.note_offset());
        let (room_offset, note_size) = (shape.room_offset(), shape.note_size());
        let segment_at = |p_type: u32, offset: u64, size: u64, p_align: u64| Elf64_Phdr {
            p_type,
            p_flags: PF_R,
            p_offset: offset,
            p_vaddr: BASE_ADDRESS + offset,
            p_paddr: BASE_ADDRESS + offset,
            p_filesz: size,
            p_memsz: size,
            p_align,
        };
        segments[NOTE_INDEX] = segment_at(PT_NOTE, room_offset, ROOM_END - room_offset, 8);
        segments.push(segment_at(PT_NOTE, ROOM_END, BUILD_ID_NOTE_SIZE, 4));
        segments.push(segment_at(
            PT_INTERP,
            path_offset,
            LINKED_PATH.len() as u64,
            1,
        ));
        if note_size > 0 {
            segments.push(segment_at(PT_NOTE, note_offset, note_size, 4));
        }
        assert_eq!(segments.len() as u64, shape.segment_count());
        segments[0].p_filesz = table_size(segments.len());
        segments[0].p_memsz = table_size(segments.len());

        elf[EHDR_SIZE as usize..ROOM_END as usize].fill(0);
        let entries = elf[EHDR_SIZE as usize..path_offset as usize]
            .as_chunks_mut::<PROGRAM_HEADER_SIZE>()
            .0
            .iter_mut();
        for (entry, segment) in entries.zip(&segments) {
            write_struct(entry, segment);
        }
        write_bytes(&mut elf, path_offset, LINKED_PATH);
        if note_size > 0 {
            let note = create_note_header(b"GNU\0", 1, (note_size - NOTE_HEADER_SIZE) as u32);
            write_bytes(&mut elf, note_offset, &note);
            let descriptor = note_offset + NOTE_HEADER_SIZE..note_offset + note_size;
            let pattern: Vec<u8> = descriptor.clone().map(toy_byte).collect();
            write_bytes(&mut elf, descriptor.start, &pattern);
        }
        let room_size = (ROOM_END - room_offset - NOTE_HEADER_SIZE) as u32;
        write_bytes(&mut elf, room_offset, &create_room_note_header(room_size));

        let ehdr = read_ehdr(original);
        let room_index = read_sections(original, &ehdr)
            .unwrap()
            .position(|section| section.sh_offset == NOTES_OFFSET)
            .unwrap();
        edit_section(&mut elf, room_index, |section| {
            section.sh_addr = BASE_ADDRESS + room_offset;
            section.sh_offset = room_offset;
            section.sh_size = ROOM_END - room_offset;
        });
        // The toy has no names for them.
        let section_at = |kind: u32, offset: u64, size: u64, alignment: u64| Elf64_Shdr {
            sh_type: kind,
            sh_flags: SHF_ALLOC,
            sh_addr: BASE_ADDRESS + offset,
            sh_offset: offset,
            sh_size: size,
            sh_addralign: alignment,
            ..create_null_section_header()
        };
        let mut sections = vec![section_at(
            SHT_PROGBITS,
            path_offset,
            LINKED_PATH.len() as u64,
            1,
        )];
        if note_size > 0 {
            sections.push(section_at(SHT_NOTE, note_offset, note_size, 4));
        }
        for section in &sections {
            elf.extend_from_slice(&[0; SHDR_SIZE]);
            let at = elf.len() - SHDR_SIZE;
            write_struct(&mut elf[at..], section);
        }
        edit_header(&mut elf, |ehdr| {
            ehdr.e_phnum = segments.len() as u16;
            ehdr.e_shnum += sections.len() as u16;
        });
        elf
    }

    /// `elf` as Bun 1.5.0 wrote the table: in the descriptor of the room.
    pub(crate) fn with_table_in_room(elf: &[u8], headers: &[Elf64_Phdr]) -> Vec<u8> {
        let mut moved = elf.to_vec();
        let (_, descriptor) = room_note(elf);
        let previous = read_ehdr(elf);
        let previous_size = table_size(usize::from(previous.e_phnum));
        moved[EHDR_SIZE as usize..][..previous_size as usize].fill(0);
        let entries = moved[descriptor.offset as usize..][..descriptor.size as usize]
            .as_chunks_mut::<PROGRAM_HEADER_SIZE>()
            .0
            .iter_mut();
        for (entry, header) in entries.zip(headers) {
            let mut header = *header;
            if header.p_type == PT_PHDR {
                header.p_offset = descriptor.offset;
                header.p_vaddr = BASE_ADDRESS + descriptor.offset;
                header.p_paddr = header.p_vaddr;
                header.p_filesz = table_size(headers.len());
                header.p_memsz = header.p_filesz;
            }
            write_struct(entry, &header);
        }
        edit_header(&mut moved, |ehdr| {
            ehdr.e_phoff = descriptor.offset;
            ehdr.e_phnum = headers.len() as u16;
        });
        moved
    }

    fn for_each_linked_front(check: impl Fn(Vec<u8>, LinkedFront, &str)) {
        for architecture in [Architecture::X86_64, Architecture::Aarch64] {
            for shape in LinkedFront::ALL {
                let elf = with_linked_front(&toy_elf(architecture, true), shape);
                check(elf, shape, &format!("{architecture:?} {shape:?}"));
            }
        }
    }

    #[test]
    fn table_grows_at_the_start_of_a_linked_file() {
        for_each_linked_front(|mut elf, shape, name| {
            let original = elf.clone();
            let table = read_table(&elf);
            let (capacity, room_note_offset) = (shape.capacity(), shape.room_note_offset());
            assert_eq!(table.capacity(), capacity, "{name}");
            assert_eq!(table.end_file_offset(), room_note_offset);
            write_table(&mut elf);

            assert_table_at_start(&elf);
            let count = shape.segment_count();
            assert_eq!(u64::from(read_ehdr(&elf).e_phnum), count);
            assert_eq!(table_segment(&elf).p_vaddr, BASE_ADDRESS + EHDR_SIZE);
            let table_end = EHDR_SIZE + count * PHDR_SIZE;
            assert!(is_zero_at(&elf, table_end, room_note_offset - table_end));
            // The path and the note of the linker lie at the end of the room, and their segments and sections say so.
            let path = segments_of_type(&elf, PT_INTERP)[0];
            let path_offset = shape.moved_path_offset();
            assert_eq!(path.p_offset, path_offset, "{name}");
            assert_eq!(path.p_vaddr, BASE_ADDRESS + path_offset);
            assert_eq!(path.p_paddr, path.p_vaddr);
            assert_eq!(
                bytes_at(&elf, path.p_offset, path.p_filesz),
                Some(LINKED_PATH)
            );
            let section = section_at(&elf, path_offset);
            assert_eq!(
                (section.sh_addr, section.sh_size),
                (path.p_vaddr, path.p_filesz)
            );
            if shape.note_size() > 0 {
                let note_offset = shape.moved_note_offset();
                let notes = segments_of_type(&elf, PT_NOTE);
                let is_moved = |note: &&Elf64_Phdr| note.p_offset == note_offset;
                let note = notes.iter().find(is_moved).unwrap();
                assert_eq!(note.p_vaddr, BASE_ADDRESS + note_offset);
                assert_eq!(
                    bytes_at(&elf, note.p_offset, note.p_filesz),
                    bytes_at(&original, shape.note_offset(), shape.note_size())
                );
                let section = section_at(&elf, note_offset);
                assert_eq!(
                    (section.sh_addr, section.sh_size),
                    (note.p_vaddr, note.p_filesz)
                );
            }
            // The note of the room keeps the bytes between the table and the path.
            let (segment, descriptor) = room_note(&elf);
            let note_end = path_offset & !7;
            assert_eq!(segment.p_offset, room_note_offset, "{name}");
            assert_eq!(segment.p_vaddr, BASE_ADDRESS + room_note_offset);
            assert_eq!(segment.p_filesz, note_end - room_note_offset);
            assert_eq!(segment.p_memsz, segment.p_filesz);
            assert_eq!(descriptor.offset + descriptor.size, note_end);
            assert!(is_zero_at(&elf, descriptor.offset, descriptor.size));
            let section = section_at(&elf, room_note_offset);
            assert_eq!(
                (section.sh_addr, section.sh_size),
                (segment.p_vaddr, segment.p_filesz)
            );
            let behind_room = ROOM_END as usize..read_ehdr(&elf).e_shoff as usize;
            assert!(elf[behind_room.clone()] == original[behind_room]);
            assert_eq!(read_table(&elf).capacity(), capacity, "{name}");

            let mut full = read_table(&elf);
            full.headers.resize(capacity, Elf64_Phdr::ZEROED);
            full.write(&mut elf).unwrap();
            assert_table_at_start(&elf);
            assert_eq!(read_table(&elf).headers.len(), capacity);
            assert_eq!(room_note(&elf).0.p_offset, room_note_offset);
            full.headers.push(Elf64_Phdr::ZEROED);
            let before = elf.clone();
            assert_eq!(full.write(&mut elf), Err(ImageError::HeaderRoomExhausted));
            assert!(elf == before);
        });
    }

    #[test]
    fn table_that_an_earlier_bun_moved_into_the_room_comes_back() {
        for_each_linked_front(|linked, shape, name| {
            // The toy has a smaller room than Bun: its descriptor holds fewer headers than the table can have.
            for added in [0, 4, 48] {
                let mut headers = read_table(&linked).headers;
                headers.resize(headers.len() + added, Elf64_Phdr::ZEROED);
                let mut expected = linked.clone();
                let mut table = read_table(&expected);
                table.headers = headers.clone();
                table.write(&mut expected).unwrap();

                let mut elf = with_table_in_room(&linked, &headers);
                assert_eq!(read_ehdr(&elf).e_phnum as usize, headers.len());
                let table = read_table(&elf);
                assert_eq!(table.capacity(), shape.capacity(), "{name}");
                assert_eq!(table.end_file_offset(), shape.room_note_offset());
                write_table(&mut elf);
                assert_table_at_start(&elf);
                assert!(elf == expected, "{name} {added}");
            }
        });
    }

    #[test]
    fn table_stays_where_the_file_does_not_say_what_lies_before_the_room() {
        let shape = LinkedFront::PathAndNote;
        let count = shape.segment_count() as usize;
        let (path_index, note_index, build_id_index) = (count - 2, count - 1, count - 3);
        let section_count = |elf: &[u8]| usize::from(read_ehdr(elf).e_shnum);
        let edits: [(&str, &dyn Fn(&mut Vec<u8>)); 9] = [
            ("segment of another type", &|elf| {
                edit_segment(elf, note_index, |segment| segment.p_type = PT_DYNAMIC)
            }),
            ("segment that reaches into the room", &|elf| {
                edit_segment(elf, note_index, |segment| segment.p_filesz += 64)
            }),
            ("segment over the table", &|elf| {
                edit_segment(elf, path_index, |segment| segment.p_offset -= 8)
            }),
            ("segments that overlap", &|elf| {
                edit_segment(elf, path_index, |segment| segment.p_filesz += 8)
            }),
            ("second mapping of the start of the file", &|elf| {
                edit_segment(elf, build_id_index, |segment| {
                    (segment.p_type, segment.p_offset) = (PT_LOAD, 0x100)
                })
            }),
            ("bytes that nothing names", &|elf| {
                let padding = shape.room_offset() - 1;
                assert!(shape.note_offset() + shape.note_size() <= padding);
                write_bytes(elf, padding, b"Z")
            }),
            ("section that no segment names", &|elf| {
                let index = section_count(elf) - 1;
                edit_section(elf, index, |section| section.sh_offset -= 4)
            }),
            ("section over a part of the room", &|elf| {
                let index = section_count(elf) - 1;
                edit_section(elf, index, |section| {
                    (section.sh_offset, section.sh_size) = (shape.room_offset() + 64, 8)
                })
            }),
            ("notes behind the room in its segment", &|elf| {
                edit_segment(elf, NOTE_INDEX, |segment| {
                    segment.p_filesz += BUILD_ID_NOTE_SIZE
                })
            }),
        ];
        for (name, edit) in edits {
            for architecture in [Architecture::X86_64, Architecture::Aarch64] {
                let mut elf = with_linked_front(&toy_elf(architecture, true), shape);
                edit(&mut elf);
                let count = usize::from(read_ehdr(&elf).e_phnum);
                assert_eq!(read_table(&elf).capacity(), count, "{name}");
                assert_stays(&elf);
                let before = elf.clone();
                write_table(&mut elf);
                assert!(elf == before, "{name} {architecture:?}");
            }
        }
    }

    #[test]
    fn write_changes_nothing_in_a_linked_file_that_is_too_short() {
        for_each_linked_front(|elf, _, name| {
            let mut table = read_table(&elf);
            for length in [ROOM_END as usize - 1, elf.len() - 1] {
                let mut shorter = elf[..length].to_vec();
                assert_eq!(
                    table.write(&mut shorter),
                    Err(ImageError::MalformedHeaders),
                    "{name}"
                );
                assert!(shorter == elf[..length]);
            }
        });
    }
}
