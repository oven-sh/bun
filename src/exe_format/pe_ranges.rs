use bun_sort::SortByNumber;
use core::mem::size_of;
use core::ops::Range;

use crate::builtins::u32_at;
use crate::cut_model::{CutCapacity, CutModel, Fill, NoCutReason, SlotCosts};
use crate::image::{
    AddressRange, Architecture, ExecutableFormat, ImageError, MappedSpan, merge_ranges,
    subtract_cuts,
};
use crate::pe::{
    self, DataDirectory, OptionalHeader64, PEFile, PEHeader, PELayout, SectionHeader, align_up_u32,
};
use crate::{Error, read_struct, write_struct};

const MAX_SECTIONS: usize = 96;
/// Tools that start a program through Detours handle no more.
pub(crate) const MAX_SECTIONS_FOR_DETOURS: usize = 32;
// The hole, and the piece behind it. In read-only data only the piece: the one in front goes on over the hole.
const SLOTS_FOR_A_CUT: usize = 2;
const SLOTS_FOR_A_CUT_IN_DATA: usize = 1;
const MIN_CUT_ALIGNMENT: u64 = 4096;
const CERTIFICATE_TABLE_ALIGNMENT: u64 = 8;
const REMOVED_SECTION_NAME: [u8; 8] = *b".trimmed";
const IMAGE_SCN_CNT_UNINITIALIZED_DATA: u32 = 0x0000_0080;
const IMAGE_SCN_MEM_READ: u32 = 0x4000_0000;
const IMAGE_SCN_MEM_WRITE: u32 = 0x8000_0000;
const IMAGE_SCN_MEM_EXECUTE: u32 = 0x2000_0000;
const IMAGE_FILE_MACHINE_AMD64: u16 = 0x8664;
const IMAGE_FILE_MACHINE_ARM64: u16 = 0xaa64;
pub(crate) const IMAGE_DIRECTORY_ENTRY_EXCEPTION: usize = 3;
const IMAGE_DIRECTORY_ENTRY_SECURITY: usize = 4;
const IMAGE_DIRECTORY_ENTRY_BASERELOC: usize = 5;
const IMAGE_DIRECTORY_ENTRY_DEBUG: usize = 6;
const DEBUG_DIRECTORY_ENTRY_SIZE: usize = 28;
const DEBUG_ENTRY_SIZE_OF_DATA: usize = 16;
const DEBUG_ENTRY_ADDRESS_OF_RAW_DATA: usize = 20;
const DEBUG_ENTRY_POINTER_TO_RAW_DATA: usize = 24;
const RELOCATION_BLOCK_HEADER_SIZE: usize = 8;
const RELOCATION_SIZE: usize = 2;
const RELOCATION_OFFSET_BITS: u32 = 12;
const IMAGE_REL_BASED_ABSOLUTE: u16 = 0;
const IMAGE_REL_BASED_DIR64: u16 = 10;
const AMD64_FUNCTION_ENTRY_SIZE: usize = 12;
const ARM64_FUNCTION_ENTRY_SIZE: usize = 8;
const ARM64_PACKED_RECORD_FLAGS: u32 = 3;

pub(crate) struct Headers {
    pub(crate) layout: PELayout,
    file_header: PEHeader,
    pub(crate) optional: OptionalHeader64,
    pub(crate) sections: Vec<SectionHeader>,
}

struct NewSection {
    header: SectionHeader,
    /// Where each part of the data begins in the section, and where it lies in the old file. Between the parts the data is zero.
    parts: Vec<(usize, Range<usize>)>,
}

struct RelocationBlock {
    page_address: u32,
    size: usize,
}

/// What the exception directory names: for each function, ascending, where it begins and how it is unwound.
pub(crate) struct FunctionTable {
    pub(crate) file_range: Range<usize>,
    pub(crate) architecture: Architecture,
}

pub(crate) fn architecture(pe: &[u8]) -> Result<Architecture, Error> {
    Ok(architecture_of(&read_headers(pe)?)?)
}

fn architecture_of(headers: &Headers) -> Result<Architecture, ImageError> {
    match headers.file_header.machine {
        IMAGE_FILE_MACHINE_AMD64 => Ok(Architecture::X86_64),
        IMAGE_FILE_MACHINE_ARM64 => Ok(Architecture::Aarch64),
        _ => Err(ImageError::UnrecognizedExecutable),
    }
}

pub(crate) fn mapped_spans(pe: &[u8]) -> Result<Vec<MappedSpan>, Error> {
    Ok(read_headers(pe)?
        .sections
        .iter()
        .filter(|section| section.size_of_raw_data > 0)
        .map(|section| MappedSpan {
            addresses: mapped_addresses(section),
            file_offset: u64::from(section.pointer_to_raw_data),
        })
        .collect())
}

pub(crate) fn cut_model(pe: &[u8]) -> CutModel {
    let format = ExecutableFormat::Pe;
    let Ok(headers) = read_headers(pe) else {
        return CutModel::without_cuts(format, MIN_CUT_ALIGNMENT, NoCutReason::HeadersUnreadable);
    };
    let section_alignment = u64::from(headers.optional.section_alignment);
    let alignment = section_alignment.max(MIN_CUT_ALIGNMENT);
    if check(pe, &headers).is_err() || headers.sections.is_empty() {
        return CutModel::without_cuts(format, alignment, NoCutReason::HeadersUnreadable);
    }
    let Ok(spans) = find_cuttable_spans(pe, &headers) else {
        return CutModel::without_cuts(format, alignment, NoCutReason::HeadersUnreadable);
    };
    let (cuttable_spans, savings): (Vec<AddressRange>, Vec<(usize, [usize; 2])>) =
        spans.into_iter().unzip();
    let (saved_in_span, saved_at_ends): (Vec<usize>, Vec<[usize; 2]>) = savings.into_iter().unzip();
    let free_slots = count_free_slots(&headers, headers.sections.len())
        .saturating_sub(slots_kept_for_the_end_of_the_function_table(&headers));
    // A cut that touches a hole takes no slot.
    let has_holes = (headers.sections.iter()).any(|section| find_hole(section, &headers).is_some());
    let fewest_slots = match saved_in_span.iter().any(|saved| *saved > 0) {
        true => SLOTS_FOR_A_CUT_IN_DATA,
        false => SLOTS_FOR_A_CUT,
    };
    if free_slots < fewest_slots && !has_holes {
        return CutModel::without_cuts(format, alignment, NoCutReason::HeaderRoomExhausted);
    }
    CutModel {
        format,
        alignment,
        capacity: CutCapacity::Cuts(free_slots / SLOTS_FOR_A_CUT),
        cuttable_spans,
        spans_cut_only_at_end: Vec::new(),
        slot_costs: Some(SlotCosts {
            free_slots,
            slots_for_a_cut: SLOTS_FOR_A_CUT,
            saved_in_span,
            saved_at_ends,
        }),
    }
}

/// Whether `remove_ranges` takes the file where there is nothing to cut.
pub(crate) fn can_be_laid_anew(pe: &[u8]) -> bool {
    read_headers(pe).is_ok_and(|headers| {
        check(pe, &headers).is_ok()
            && create_new_sections(&headers, &[]).is_ok()
            && compute_size_of_headers(
                &headers,
                headers.sections.len() + slots_kept_for_a_program(&headers.sections),
            )
            .is_ok()
    })
}

pub(crate) fn remove_ranges(
    pe: &mut Vec<u8>,
    cuts: &[AddressRange],
    fills: &[Fill],
) -> Result<(), Error> {
    let layout = PEFile::layout_of(pe)?;
    let mut file = PEFile::from_layout(core::mem::take(pe), layout);
    let result = remove_ranges_in(&mut file, cuts, fills);
    *pe = core::mem::take(&mut file.data);
    result
}

/// Lays the data of the sections anew, behind a table that has that many free slots. The table ends in front of the address of the first section.
pub(crate) fn make_room_for_section_headers(file: &mut PEFile, count: usize) -> Result<(), Error> {
    let headers = read_checked_headers(file)?;
    let new_sections = create_new_sections(&headers, &[])?;
    write_sections_behind_table(file, &headers, new_sections, count)
}

/// Lays the data of the sections anew, with `raw_size` bytes in the file for the section at `address`.
pub(crate) fn resize_data_of_section(
    file: &mut PEFile,
    address: u32,
    raw_size: u32,
    free_slots: usize,
) -> Result<(), Error> {
    let headers = read_checked_headers(file)?;
    let mut new_sections = create_new_sections(&headers, &[])?;
    let section = (new_sections.iter_mut())
        .find(|section| section.header.virtual_address == address)
        .ok_or(pe::Error::InvalidPEFile)?;
    let start = section.header.pointer_to_raw_data as usize;
    let kept = raw_size.min(section.header.size_of_raw_data) as usize;
    section.parts = vec![(0, start..start + kept)];
    section.header.size_of_raw_data = raw_size;
    write_sections_behind_table(file, &headers, new_sections, free_slots)
}

/// The holes that an earlier cut has left are zeros in the file again, each in the section that it was cut out of, and their slots
/// in the table are free. A hole that holds any of `stay_cut`, which is ascending, stays.
pub(crate) fn fill_holes(pe: &mut Vec<u8>, stay_cut: &[AddressRange]) -> Result<(), Error> {
    let layout = PEFile::layout_of(pe)?;
    let mut file = PEFile::from_layout(core::mem::take(pe), layout);
    let result = fill_holes_in(&mut file, stay_cut);
    *pe = core::mem::take(&mut file.data);
    result
}

fn fill_holes_in(file: &mut PEFile, stay_cut: &[AddressRange]) -> Result<(), Error> {
    let headers = read_checked_headers(file)?;
    if !(headers.sections.iter()).any(|section| find_hole(section, &headers).is_some()) {
        return Ok(());
    }
    let pieces = create_new_sections(&headers, &[])?;
    let new_sections = join_pieces_over_holes(pieces, &headers, stay_cut)?;
    write_sections(file, &headers, new_sections)
}

fn remove_ranges_in(file: &mut PEFile, cuts: &[AddressRange], fills: &[Fill]) -> Result<(), Error> {
    let mut headers = read_checked_headers(file)?;
    check_cuts(&file.data, &headers, cuts)?;
    let mut new_sections = create_new_sections(&headers, cuts)?;
    remove_relocations(&mut file.data, &mut headers, cuts, fills)?;
    remove_function_entries(&mut file.data, &mut headers, &mut new_sections, fills)?;
    write_sections(file, &headers, new_sections)
}

fn read_checked_headers(file: &mut PEFile) -> Result<Headers, Error> {
    file.strip_authenticode()?;
    let headers = read_headers(&file.data)?;
    check(&file.data, &headers)?;
    Ok(headers)
}

fn write_sections(
    file: &mut PEFile,
    headers: &Headers,
    new_sections: Vec<NewSection>,
) -> Result<(), Error> {
    let free_slots = slots_kept_for_a_program(&headers.sections);
    write_sections_behind_table(file, headers, new_sections, free_slots)
}

fn write_sections_behind_table(
    file: &mut PEFile,
    headers: &Headers,
    mut new_sections: Vec<NewSection>,
    free_slots: usize,
) -> Result<(), Error> {
    let size_of_headers = compute_size_of_headers(headers, new_sections.len() + free_slots)?;
    let mut bytes = write_image(&file.data, headers, &mut new_sections, size_of_headers)?;
    update_debug_directory(&mut bytes, headers, &new_sections)?;
    file.data = bytes;
    file.num_sections = new_sections.len() as u16;
    file.recompute_pe_checksum()?;
    Ok(())
}

pub(crate) fn read_headers(pe: &[u8]) -> Result<Headers, pe::Error> {
    let layout = PEFile::layout_of(pe)?;
    Ok(Headers {
        layout,
        file_header: read_struct(&pe[layout.pe_header_offset..]),
        optional: read_struct(&pe[layout.optional_header_offset..]),
        sections: pe[layout.section_headers_offset..]
            .as_chunks::<{ size_of::<SectionHeader>() }>()
            .0
            .iter()
            .take(usize::from(layout.num_sections))
            .map(|bytes| read_struct(bytes))
            .collect(),
    })
}

fn write_u32_at(bytes: &mut [u8], offset: usize, value: u32) {
    bytes[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

fn to_u32(value: u64) -> Result<u32, pe::Error> {
    u32::try_from(value).map_err(|_| pe::Error::Overflow)
}

pub(crate) fn effective_virtual_size(section: &SectionHeader) -> u32 {
    if section.virtual_size == 0 {
        section.size_of_raw_data
    } else {
        section.virtual_size
    }
}

pub(crate) fn size_of_pages(headers: &Headers, section: &SectionHeader) -> Result<u32, pe::Error> {
    let size = effective_virtual_size(section).max(1);
    align_up_u32(size, headers.optional.section_alignment)
}

pub(crate) fn widen_address_range(address: u32, size: u32) -> AddressRange {
    let start = u64::from(address);
    let end = start + u64::from(size);
    AddressRange { start, end }
}

pub(crate) fn directory_addresses(directory: DataDirectory) -> AddressRange {
    widen_address_range(directory.virtual_address, directory.size)
}

fn mapped_addresses(section: &SectionHeader) -> AddressRange {
    let size = section
        .size_of_raw_data
        .min(effective_virtual_size(section));
    widen_address_range(section.virtual_address, size)
}

pub(crate) fn find_directory(headers: &Headers, index: usize) -> Option<DataDirectory> {
    if index >= headers.optional.number_of_rva_and_sizes as usize {
        return None;
    }
    let directory = *headers.optional.data_directories.get(index)?;
    (directory.size > 0).then_some(directory)
}

pub(crate) fn find_file_range(headers: &Headers, addresses: AddressRange) -> Option<Range<usize>> {
    let section = headers
        .sections
        .iter()
        .find(|section| mapped_addresses(section).contains(addresses))?;
    let offset = addresses.start - u64::from(section.virtual_address);
    let start = section.pointer_to_raw_data as usize + offset as usize;
    Some(start..start + addresses.len() as usize)
}

fn check(pe: &[u8], headers: &Headers) -> Result<(), Error> {
    if headers.file_header.pointer_to_symbol_table != 0 {
        return Err(ImageError::MalformedHeaders.into());
    }
    check_section_addresses(headers)?;
    check_header_room(headers)?;
    check_file_layout(pe.len(), headers)?;
    collect_debug_data(pe, headers)?;
    check_relocation_blocks(pe, headers)?;
    find_function_table(headers)?;
    Ok(())
}

fn check_section_addresses(headers: &Headers) -> Result<(), Error> {
    let mut expected_address: Option<u32> = None;
    for section in &headers.sections {
        let address = section.virtual_address;
        if expected_address.is_some_and(|expected| expected != address) {
            return Err(ImageError::MalformedHeaders.into());
        }
        let size = size_of_pages(headers, section)?;
        expected_address = Some(address.checked_add(size).ok_or(pe::Error::Overflow)?);
    }
    Ok(())
}

fn check_header_room(headers: &Headers) -> Result<(), ImageError> {
    let Some(first) = headers.sections.first() else {
        return Ok(());
    };
    let room_end = first.virtual_address;
    let file_alignment = headers.optional.file_alignment;
    if !room_end.is_multiple_of(file_alignment) || headers.optional.size_of_headers > room_end {
        return Err(ImageError::MalformedHeaders);
    }
    Ok(())
}

fn check_file_layout(file_size: usize, headers: &Headers) -> Result<(), ImageError> {
    let mut raw_data_end = 0;
    for section in &headers.sections {
        if section.size_of_raw_data == 0 {
            continue;
        }
        let start = u64::from(section.pointer_to_raw_data);
        if start < raw_data_end {
            return Err(ImageError::MalformedHeaders);
        }
        raw_data_end = start + u64::from(section.size_of_raw_data);
    }
    let certificate_table = headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_SECURITY];
    let certificate_start = u64::from(certificate_table.virtual_address);
    let certificate_end = certificate_start + u64::from(certificate_table.size);
    let expected_size = if certificate_start == 0 || certificate_end == certificate_start {
        raw_data_end
    } else if certificate_start == raw_data_end {
        crate::align_up(certificate_end, CERTIFICATE_TABLE_ALIGNMENT)
    } else {
        return Err(ImageError::MalformedHeaders);
    };
    if file_size as u64 != expected_size {
        return Err(ImageError::MalformedHeaders);
    }
    Ok(())
}

fn collect_debug_data(pe: &[u8], headers: &Headers) -> Result<Vec<AddressRange>, ImageError> {
    let Some(directory) = find_directory(headers, IMAGE_DIRECTORY_ENTRY_DEBUG) else {
        return Ok(Vec::new());
    };
    let extent = find_file_range(headers, directory_addresses(directory))
        .ok_or(ImageError::MalformedHeaders)?;
    let mut ranges = Vec::new();
    for entry in pe[extent].as_chunks::<DEBUG_DIRECTORY_ENTRY_SIZE>().0 {
        let size = u32_at(entry, DEBUG_ENTRY_SIZE_OF_DATA);
        if size == 0 {
            continue;
        }
        let address = u32_at(entry, DEBUG_ENTRY_ADDRESS_OF_RAW_DATA);
        let data = widen_address_range(address, size);
        if address == 0 || find_file_range(headers, data).is_none() {
            return Err(ImageError::MalformedHeaders);
        }
        ranges.push(data);
    }
    Ok(ranges)
}

fn overlaps_cut(range: AddressRange, cuts: &[AddressRange]) -> bool {
    let index = cuts.partition_point(|cut| cut.end <= range.start);
    cuts.get(index).is_some_and(|cut| cut.start < range.end)
}

fn is_address_in_cut(address: u32, cuts: &[AddressRange]) -> bool {
    overlaps_cut(widen_address_range(address, 1), cuts)
}

fn find_required_ranges(pe: &[u8], headers: &Headers) -> Result<Vec<AddressRange>, Error> {
    let mut required = collect_debug_data(pe, headers)?;
    required.push(widen_address_range(
        headers.optional.address_of_entry_point,
        1,
    ));
    for index in 0..headers.optional.data_directories.len() {
        if index == IMAGE_DIRECTORY_ENTRY_SECURITY {
            continue;
        }
        if let Some(directory) = find_directory(headers, index) {
            required.push(directory_addresses(directory));
        }
    }
    Ok(required)
}

pub(crate) fn is_hole(section: &SectionHeader) -> bool {
    section.name == REMOVED_SECTION_NAME && section.size_of_raw_data == 0
}

/// Whether a cut in the section needs no section of its own: what is left in front of it goes on in memory, where Windows gives
/// zeros. In code they would be instructions.
fn goes_on_over_holes(section: &SectionHeader, headers: &Headers) -> bool {
    can_be_cut(section)
        && section.characteristics & IMAGE_SCN_MEM_EXECUTE == 0
        && !is_function_table(section, headers)
}

/// The hole that the section is, or that it ends with.
fn find_hole(section: &SectionHeader, headers: &Headers) -> Option<AddressRange> {
    let whole = widen_address_range(section.virtual_address, effective_virtual_size(section));
    if is_hole(section) {
        return Some(whole);
    }
    let end = AddressRange {
        start: mapped_addresses(section).end,
        end: whole.end,
    };
    let alignment = u64::from(headers.optional.section_alignment);
    let is_cut = !end.is_empty() && end.start.is_multiple_of(alignment);
    (is_cut && goes_on_over_holes(section, headers)).then_some(end)
}

/// Each span with the slots that every cut in it saves, and those that one saves which begins where the span begins, and one which
/// ends where it ends: at an end of its section no piece is left on that side, and a hole that lies there takes the cut in.
fn find_cuttable_spans(
    pe: &[u8],
    headers: &Headers,
) -> Result<Vec<(AddressRange, (usize, [usize; 2]))>, Error> {
    let required = merge_ranges(find_required_ranges(pe, headers)?);
    let sections = &headers.sections;
    let alignment = headers.optional.section_alignment;
    let mut spans = Vec::new();
    for (index, section) in sections.iter().enumerate() {
        if !can_be_cut(section) {
            continue;
        }
        let mapped = mapped_addresses(section);
        let pages = u64::from(align_up_u32(effective_virtual_size(section), alignment)?);
        let is_hole_at = |index: Option<usize>| {
            index
                .and_then(|index| sections.get(index))
                .is_some_and(is_hole)
        };
        let is_behind_hole = is_hole_at(index.checked_sub(1));
        let goes_on = goes_on_over_holes(section, headers);
        let (saved_in_span, saved_at_start, saved_at_end, end) = if goes_on {
            let previous = index.checked_sub(1).map(|index| &sections[index]);
            let is_behind_hole = is_behind_hole
                || previous.is_some_and(|previous| goes_on_over_start(previous, section, headers));
            let saved_in_span = SLOTS_FOR_A_CUT - SLOTS_FOR_A_CUT_IN_DATA;
            (saved_in_span, usize::from(is_behind_hole), 1, mapped.end)
        } else {
            let saved_at_start = 1 + usize::from(is_behind_hole);
            let saved_at_end = 1 + usize::from(is_hole_at(Some(index + 1)));
            (0, saved_at_start, saved_at_end, mapped.start + pages)
        };
        for span in subtract_cuts(mapped, &required) {
            let saved_at_ends = [
                usize::from(span.start == mapped.start) * saved_at_start,
                usize::from(span.end == end) * saved_at_end,
            ];
            spans.push((span, (saved_in_span, saved_at_ends)));
        }
    }
    Ok(spans)
}

/// Whether both are pieces of one section, and the hole between them belongs to the first. It takes in what is cut at the start
/// of the second.
fn goes_on_over_start(first: &SectionHeader, second: &SectionHeader, headers: &Headers) -> bool {
    !is_hole(first)
        && are_pieces_of_one_section(first, second)
        && find_hole(first, headers).is_some()
}

fn join_holes_that_touch(sections: &mut Vec<NewSection>) {
    sections.dedup_by(|next, previous| {
        let touch = is_hole(&previous.header)
            && is_hole(&next.header)
            && previous.header.virtual_address + previous.header.virtual_size
                == next.header.virtual_address;
        if touch {
            previous.header.virtual_size += next.header.virtual_size;
        }
        touch
    });
}

fn can_be_cut(section: &SectionHeader) -> bool {
    section.size_of_raw_data > 0 && section.characteristics & IMAGE_SCN_MEM_WRITE == 0
}

fn are_pieces_of_one_section(first: &SectionHeader, second: &SectionHeader) -> bool {
    first.name == second.name && first.characteristics == second.characteristics
}

/// A cut begins at a multiple of the alignment, so what it leaves in front of it ends there. The table of functions ends with its
/// last entry.
fn can_end_at_a_cut(section: &SectionHeader, headers: &Headers) -> bool {
    let alignment = headers.optional.section_alignment;
    can_be_cut(section) && section.virtual_size.is_multiple_of(alignment)
        || is_function_table(section, headers)
}

/// What is found by its name is read from where it begins.
fn is_found_by_name(section: &SectionHeader) -> bool {
    section.name.starts_with(b".bun")
}

fn take_in(section: &mut NewSection, next: NewSection) {
    let offset = (next.header.virtual_address - section.header.virtual_address) as usize;
    section.header.virtual_size = offset as u32 + effective_virtual_size(&next.header);
    section.header.size_of_raw_data = offset as u32 + next.header.size_of_raw_data;
    let parts = next.parts.into_iter();
    (section.parts).extend(parts.map(|(start, source)| (offset + start, source)));
}

/// A hole that a section goes on over is filled in it, and the next piece of that section follows.
/// A hole between two pieces of one section goes back to that section. One in front of a piece, behind a section that ends where no
/// cut begins, goes to the section of that piece as its beginning. Of any other hole the table does not say whose it is, and it stays.
fn join_pieces_over_holes(
    pieces: Vec<NewSection>,
    headers: &Headers,
    stay_cut: &[AddressRange],
) -> Result<Vec<NewSection>, Error> {
    let can_be_filled = |hole: &SectionHeader| {
        let addresses = widen_address_range(hole.virtual_address, hole.virtual_size);
        is_hole(hole) && !overlaps_cut(addresses, stay_cut)
    };
    let mut joined: Vec<NewSection> = Vec::with_capacity(pieces.len());
    let mut last_ended_with_hole = false;
    for mut piece in pieces {
        let follows = last_ended_with_hole;
        last_ended_with_hole = !is_hole(&piece.header)
            && find_hole(&piece.header, headers).is_some_and(|hole| !overlaps_cut(hole, stay_cut));
        if last_ended_with_hole {
            let size = effective_virtual_size(&piece.header);
            piece.header.size_of_raw_data = align_up_u32(size, headers.optional.file_alignment)?;
        }
        if follows
            && let Some(last) = joined.last_mut()
            && are_pieces_of_one_section(&last.header, &piece.header)
        {
            take_in(last, piece);
            continue;
        }
        let is_behind_hole = (joined.last()).is_some_and(|last| can_be_filled(&last.header));
        if !is_behind_hole || !can_be_cut(&piece.header) {
            joined.push(piece);
            continue;
        }
        let in_front = joined
            .len()
            .checked_sub(2)
            .map(|index| &joined[index].header);
        let is_inside = in_front.is_some_and(|in_front| {
            can_be_cut(in_front) && are_pieces_of_one_section(in_front, &piece.header)
        });
        let is_beginning = !is_found_by_name(&piece.header)
            && !in_front.is_some_and(|in_front| can_end_at_a_cut(in_front, headers));
        if !is_inside && !is_beginning {
            joined.push(piece);
            continue;
        }
        let Some(hole) = joined.pop() else { continue };
        if !is_inside {
            joined.push(NewSection {
                header: SectionHeader {
                    virtual_address: hole.header.virtual_address,
                    virtual_size: 0,
                    size_of_raw_data: 0,
                    ..piece.header
                },
                parts: Vec::new(),
            });
        }
        if let Some(section) = joined.last_mut() {
            take_in(section, piece);
        }
    }
    Ok(joined)
}

fn check_cuts(pe: &[u8], headers: &Headers, cuts: &[AddressRange]) -> Result<(), Error> {
    let required = find_required_ranges(pe, headers)?;
    if required.iter().any(|range| overlaps_cut(*range, cuts)) {
        return Err(ImageError::CutHoldsHeaders.into());
    }
    Ok(())
}

fn create_new_sections(headers: &Headers, cuts: &[AddressRange]) -> Result<Vec<NewSection>, Error> {
    let file_alignment = headers.optional.file_alignment;
    let mut new_sections: Vec<NewSection> =
        Vec::with_capacity(headers.sections.len() + 2 * cuts.len());
    for (index, section) in headers.sections.iter().enumerate() {
        let range = widen_address_range(section.virtual_address, effective_virtual_size(section));
        let first_cut = cuts.partition_point(|cut| cut.end <= range.start);
        let cut_count = cuts[first_cut..].partition_point(|cut| cut.start < range.end);
        let section_cuts = &cuts[first_cut..first_cut + cut_count];
        if section_cuts.is_empty() {
            let start = section.pointer_to_raw_data as usize;
            new_sections.push(NewSection {
                header: *section,
                parts: vec![(0, start..start + section.size_of_raw_data as usize)],
            });
            continue;
        }
        let cut_before = find_hole(section, headers).filter(|_| !is_hole(section));
        let holes = merge_ranges(section_cuts.iter().copied().chain(cut_before).collect());
        let mut pieces = Vec::with_capacity(2 * holes.len() + 1);
        for piece in subtract_cuts(range, &holes) {
            pieces.push(create_retained_piece(section, piece, file_alignment)?);
        }
        for hole in holes {
            pieces.push(create_removed_section(hole)?);
        }
        pieces.sort_by_number(|piece| piece.header.virtual_address);
        if goes_on_over_holes(section, headers) {
            let previous = index.checked_sub(1).map(|index| &headers.sections[index]);
            let is_taken_in = is_hole(&pieces[0].header)
                && previous.is_some_and(|previous| goes_on_over_start(previous, section, headers));
            if is_taken_in && let Some(last) = new_sections.last_mut() {
                go_on_over(last, &pieces.remove(0));
            }
            pieces.dedup_by(|next, previous| {
                let is_taken_in = is_hole(&next.header);
                if is_taken_in {
                    go_on_over(previous, next);
                }
                is_taken_in
            });
        }
        new_sections.append(&mut pieces);
    }
    join_holes_that_touch(&mut new_sections);
    let kept_slots = slots_kept_for_a_program(&headers.sections);
    let max_sections =
        (headers.sections.len() + kept_slots).clamp(MAX_SECTIONS_FOR_DETOURS, MAX_SECTIONS);
    if new_sections.len() + kept_slots > max_sections {
        return Err(ImageError::TooManyCuts.into());
    }
    Ok(new_sections)
}

fn go_on_over(section: &mut NewSection, hole: &NewSection) {
    let end = hole.header.virtual_address + hole.header.virtual_size;
    section.header.virtual_size = end - section.header.virtual_address;
}

fn create_retained_piece(
    section: &SectionHeader,
    piece: AddressRange,
    file_alignment: u32,
) -> Result<NewSection, Error> {
    let address = to_u32(piece.start)?;
    let size = to_u32(piece.len())?;
    let section_offset = address - section.virtual_address;
    let remaining_raw_size = section.size_of_raw_data.saturating_sub(section_offset);
    let raw_size = remaining_raw_size.min(align_up_u32(size, file_alignment)?);
    let start = section.pointer_to_raw_data as usize + section_offset as usize;
    Ok(NewSection {
        header: SectionHeader {
            virtual_size: size,
            virtual_address: address,
            size_of_raw_data: raw_size,
            ..*section
        },
        parts: vec![(0, start..start + raw_size as usize)],
    })
}

/// Windows maps a section without any access flag as pages that cannot be read. Other code in the process may read all sections
/// of a module.
fn create_removed_section(cut: AddressRange) -> Result<NewSection, Error> {
    Ok(NewSection {
        header: SectionHeader {
            name: REMOVED_SECTION_NAME,
            virtual_size: to_u32(cut.len())?,
            virtual_address: to_u32(cut.start)?,
            characteristics: IMAGE_SCN_CNT_UNINITIALIZED_DATA | IMAGE_SCN_MEM_READ,
            ..read_struct(&[0; size_of::<SectionHeader>()])
        },
        parts: Vec::new(),
    })
}

fn find_relocation_file_range(headers: &Headers) -> Result<Option<Range<usize>>, pe::Error> {
    let Some(directory) = find_directory(headers, IMAGE_DIRECTORY_ENTRY_BASERELOC) else {
        return Ok(None);
    };
    find_file_range(headers, directory_addresses(directory))
        .map(Some)
        .ok_or(pe::Error::InvalidPEFile)
}

fn read_relocation_block(blocks: &[u8], offset: usize) -> Result<RelocationBlock, pe::Error> {
    let remaining = blocks.len() - offset;
    if remaining < RELOCATION_BLOCK_HEADER_SIZE {
        return Err(pe::Error::InvalidPEFile);
    }
    let page_address = u32_at(blocks, offset);
    let size = u32_at(blocks, offset + 4) as usize;
    let is_valid_size =
        size >= RELOCATION_BLOCK_HEADER_SIZE && size.is_multiple_of(4) && size <= remaining;
    if !is_valid_size {
        return Err(pe::Error::InvalidPEFile);
    }
    Ok(RelocationBlock { page_address, size })
}

fn check_relocation_blocks(pe: &[u8], headers: &Headers) -> Result<(), pe::Error> {
    let Some(extent) = find_relocation_file_range(headers)? else {
        return Ok(());
    };
    let blocks = &pe[extent];
    let mut offset = 0;
    while offset < blocks.len() {
        offset += read_relocation_block(blocks, offset)?.size;
    }
    Ok(())
}

fn remove_relocations(
    pe: &mut [u8],
    headers: &mut Headers,
    cuts: &[AddressRange],
    fills: &[Fill],
) -> Result<(), pe::Error> {
    let Some(extent) = find_relocation_file_range(headers)? else {
        return Ok(());
    };
    let filled = fills.iter().map(|fill| fill.range);
    let removed = merge_ranges(filled.chain(cuts.iter().copied()).collect());
    let retained_size = compact_relocation_blocks(&mut pe[extent], cuts, &removed)?;
    headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_BASERELOC].size = retained_size as u32;
    Ok(())
}

fn compact_relocation_blocks(
    blocks: &mut [u8],
    cuts: &[AddressRange],
    removed: &[AddressRange],
) -> Result<usize, pe::Error> {
    let mut read_offset = 0;
    let mut write_offset = 0;
    while read_offset < blocks.len() {
        let block = read_relocation_block(blocks, read_offset)?;
        if !is_address_in_cut(block.page_address, cuts) {
            blocks.copy_within(read_offset..read_offset + block.size, write_offset);
            let moved = &mut blocks[write_offset..write_offset + block.size];
            write_offset += compact_relocation_block(moved, block.page_address, removed);
        }
        read_offset += block.size;
    }
    blocks[write_offset..].fill(0);
    Ok(write_offset)
}

/// The size of the block without the pointers that lie in `removed`, to which the loader would add where it has put the image.
fn compact_relocation_block(block: &mut [u8], page: u32, removed: &[AddressRange]) -> usize {
    let size = block.len();
    let entries = block[RELOCATION_BLOCK_HEADER_SIZE..].as_chunks_mut().0;
    let kind = |entry: [u8; RELOCATION_SIZE]| u16::from_le_bytes(entry) >> RELOCATION_OFFSET_BITS;
    let is_removed = |entry: [u8; RELOCATION_SIZE]| {
        let offset = u16::from_le_bytes(entry) & ((1 << RELOCATION_OFFSET_BITS) - 1);
        let start = u64::from(page) + u64::from(offset);
        let end = start + size_of::<u64>() as u64;
        let index = removed.partition_point(|range| range.end <= start);
        kind(entry) == IMAGE_REL_BASED_DIR64
            && (removed.get(index)).is_some_and(|range| range.contains(AddressRange { start, end }))
    };
    if !entries.iter().any(|entry| is_removed(*entry)) {
        return size;
    }
    let mut count = 0;
    for index in 0..entries.len() {
        let entry = entries[index];
        if kind(entry) != IMAGE_REL_BASED_ABSOLUTE && !is_removed(entry) {
            entries[count] = entry;
            count += 1;
        }
    }
    if count == 0 {
        return 0;
    }
    // A block begins at a multiple of four.
    entries[count..].fill(IMAGE_REL_BASED_ABSOLUTE.to_le_bytes());
    let size = RELOCATION_BLOCK_HEADER_SIZE + count.next_multiple_of(2) * RELOCATION_SIZE;
    write_u32_at(block, size_of::<u32>(), size as u32);
    size
}

pub(crate) fn function_entry_size(architecture: Architecture) -> usize {
    match architecture {
        Architecture::X86_64 => AMD64_FUNCTION_ENTRY_SIZE,
        Architecture::Aarch64 => ARM64_FUNCTION_ENTRY_SIZE,
    }
}

pub(crate) fn find_function_table(headers: &Headers) -> Result<Option<FunctionTable>, pe::Error> {
    let directory = find_directory(headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION);
    let (Some(directory), Ok(architecture)) = (directory, architecture_of(headers)) else {
        return Ok(None);
    };
    let file_range = find_file_range(headers, directory_addresses(directory))
        .filter(|range| (range.len()).is_multiple_of(function_entry_size(architecture)))
        .ok_or(pe::Error::InvalidPEFile)?;
    Ok(Some(FunctionTable {
        file_range,
        architecture,
    }))
}

/// The section holds the table and nothing else.
pub(crate) fn is_function_table(section: &SectionHeader, headers: &Headers) -> bool {
    find_directory(headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION).is_some_and(|directory| {
        directory.virtual_address == section.virtual_address
            && directory.size == effective_virtual_size(section)
    })
}

fn remove_function_entries(
    pe: &mut [u8],
    headers: &mut Headers,
    new_sections: &mut Vec<NewSection>,
    fills: &[Fill],
) -> Result<(), Error> {
    let Some(table) = find_function_table(headers)? else {
        return Ok(());
    };
    let holes = (new_sections.iter()).filter_map(|section| find_hole(&section.header, headers));
    let removed = merge_ranges(holes.chain(fills.iter().map(|fill| fill.range)).collect());
    let entries = &mut pe[table.file_range];
    let retained_size = compact_function_entries(entries, table.architecture, &removed) as u32;
    end_section_of_function_table(headers, new_sections, retained_size)?;
    let directory = &mut headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION];
    directory.size = retained_size;
    if retained_size == 0 {
        directory.virtual_address = 0;
    }
    Ok(())
}

fn compact_function_entries(
    entries: &mut [u8],
    architecture: Architecture,
    removed: &[AddressRange],
) -> usize {
    let entry_size = function_entry_size(architecture);
    let mut write_offset = 0;
    for read_offset in (0..entries.len()).step_by(entry_size) {
        let function = u32_at(entries, read_offset);
        let record = u32_at(entries, read_offset + entry_size - 4);
        let is_packed =
            architecture == Architecture::Aarch64 && record & ARM64_PACKED_RECORD_FLAGS != 0;
        let is_removed = is_address_in_cut(function, removed)
            || !is_packed && is_address_in_cut(record, removed);
        if !is_removed {
            entries.copy_within(read_offset..read_offset + entry_size, write_offset);
            write_offset += entry_size;
        }
    }
    entries[write_offset..].fill(0);
    write_offset
}

/// Some readers take all of the section for the table. The pages that the section gives up become a hole.
fn end_section_of_function_table(
    headers: &Headers,
    new_sections: &mut Vec<NewSection>,
    retained_size: u32,
) -> Result<(), Error> {
    let is_table = |section: &NewSection| is_function_table(&section.header, headers);
    let Some(index) = new_sections.iter().position(is_table) else {
        return Ok(());
    };
    let section = new_sections[index].header;
    let alignment = headers.optional.section_alignment;
    let end_of_pages = |size: u32| -> Result<u64, pe::Error> {
        Ok(widen_address_range(section.virtual_address, align_up_u32(size, alignment)?).end)
    };
    let given_up = AddressRange {
        start: end_of_pages(retained_size)?,
        end: end_of_pages(effective_virtual_size(&section))?,
    };
    let mut pieces = Vec::with_capacity(2);
    if retained_size > 0 {
        let retained = widen_address_range(section.virtual_address, retained_size);
        let file_alignment = headers.optional.file_alignment;
        pieces.push(create_retained_piece(&section, retained, file_alignment)?);
    }
    if !given_up.is_empty() {
        pieces.push(create_removed_section(given_up)?);
    }
    let is_in_front_of_hole =
        (new_sections.get(index + 1)).is_some_and(|next| is_hole(&next.header));
    let takes_a_slot = pieces.len() > 1 && !is_in_front_of_hole;
    if takes_a_slot && count_free_slots(headers, new_sections.len()) == 0 {
        return Ok(());
    }
    new_sections.splice(index..=index, pieces);
    join_holes_that_touch(new_sections);
    Ok(())
}

fn slots_kept_for_the_end_of_the_function_table(headers: &Headers) -> usize {
    let sections = &headers.sections;
    let is_table = |section: &SectionHeader| is_function_table(section, headers);
    let Some(index) = sections.iter().position(is_table) else {
        return 0;
    };
    let has_pages_to_give_up =
        effective_virtual_size(&sections[index]) > headers.optional.section_alignment;
    usize::from(has_pages_to_give_up && !sections.get(index + 1).is_some_and(is_hole))
}

fn count_free_slots(headers: &Headers, section_count: usize) -> usize {
    let room_end = (headers.sections.first()).map_or(0, |first| first.virtual_address as usize);
    let room = room_end.saturating_sub(headers.layout.section_headers_offset);
    let slots = MAX_SECTIONS_FOR_DETOURS.min(room / size_of::<SectionHeader>());
    slots.saturating_sub(section_count + slots_kept_for_a_program(&headers.sections))
}

// The section of a program takes the place of the one that is there.
fn slots_kept_for_a_program(sections: &[SectionHeader]) -> usize {
    usize::from(!sections.iter().any(pe::is_payload_section))
}

fn compute_size_of_headers(headers: &Headers, slot_count: usize) -> Result<u32, Error> {
    let table_size = size_of::<SectionHeader>() * slot_count;
    let table_end = to_u32((headers.layout.section_headers_offset + table_size) as u64)?;
    let size_of_headers = align_up_u32(table_end, headers.optional.file_alignment)?
        .max(headers.optional.size_of_headers);
    match headers.sections.first() {
        Some(first) if size_of_headers <= first.virtual_address => Ok(size_of_headers),
        _ => Err(ImageError::HeaderRoomExhausted.into()),
    }
}

fn assign_raw_data_pointers(
    new_sections: &mut [NewSection],
    size_of_headers: u32,
    file_alignment: u32,
) -> Result<u32, pe::Error> {
    let mut file_end = size_of_headers;
    for section in new_sections {
        let raw_size = section.header.size_of_raw_data;
        if raw_size == 0 {
            section.header.pointer_to_raw_data = 0;
            continue;
        }
        let start = align_up_u32(file_end, file_alignment)?;
        section.header.pointer_to_raw_data = start;
        file_end = start.checked_add(raw_size).ok_or(pe::Error::Overflow)?;
    }
    Ok(file_end)
}

fn write_image(
    pe: &[u8],
    headers: &Headers,
    new_sections: &mut [NewSection],
    size_of_headers: u32,
) -> Result<Vec<u8>, Error> {
    let layout = headers.layout;
    let file_alignment = headers.optional.file_alignment;
    let file_size = assign_raw_data_pointers(new_sections, size_of_headers, file_alignment)?;

    let mut bytes = vec![0u8; file_size as usize];
    let table_offset = layout.section_headers_offset;
    bytes[..table_offset].copy_from_slice(&pe[..table_offset]);
    for (index, section) in new_sections.iter().enumerate() {
        let entry_offset = table_offset + index * size_of::<SectionHeader>();
        write_struct(&mut bytes[entry_offset..], &section.header);
        for (offset, source) in section.parts.iter().filter(|part| !part.1.is_empty()) {
            let start = section.header.pointer_to_raw_data as usize + offset;
            bytes[start..start + source.len()].copy_from_slice(&pe[source.clone()]);
        }
    }

    let file_header = PEHeader {
        number_of_sections: new_sections.len() as u16,
        ..headers.file_header
    };
    write_struct(&mut bytes[layout.pe_header_offset..], &file_header);
    let optional = OptionalHeader64 {
        size_of_headers,
        ..headers.optional
    };
    write_struct(&mut bytes[layout.optional_header_offset..], &optional);
    Ok(bytes)
}

fn file_offset_of(sections: &[NewSection], rva: u32) -> Option<u32> {
    let address = widen_address_range(rva, 1);
    let header = sections
        .iter()
        .map(|section| &section.header)
        .find(|header| mapped_addresses(header).contains(address))?;
    Some(header.pointer_to_raw_data + (rva - header.virtual_address))
}

fn update_debug_directory(
    bytes: &mut [u8],
    headers: &Headers,
    sections: &[NewSection],
) -> Result<(), ImageError> {
    let Some(directory) = find_directory(headers, IMAGE_DIRECTORY_ENTRY_DEBUG) else {
        return Ok(());
    };
    let start = file_offset_of(sections, directory.virtual_address)
        .ok_or(ImageError::MalformedHeaders)? as usize;
    let extent = start..start + directory.size as usize;
    for entry in bytes[extent]
        .as_chunks_mut::<DEBUG_DIRECTORY_ENTRY_SIZE>()
        .0
    {
        if u32_at(entry, DEBUG_ENTRY_SIZE_OF_DATA) == 0 {
            continue;
        }
        let address = u32_at(entry, DEBUG_ENTRY_ADDRESS_OF_RAW_DATA);
        let offset = file_offset_of(sections, address).ok_or(ImageError::MalformedHeaders)?;
        write_u32_at(entry, DEBUG_ENTRY_POINTER_TO_RAW_DATA, offset);
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests;
