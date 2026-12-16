//! Unwind information for the code in the `.bun` section. For an address in a loaded image Windows looks at the
//! exception directory of that image and at nothing else, so a table registered at run time can't do it.

use core::mem::size_of;
use core::ops::Range;

use crate::builtins::u32_at;
use crate::image::Architecture;
use crate::pe::{DataDirectory, Error, PEFile, SectionHeader, align_up_u32, is_payload_section};
use crate::pe_ranges::{
    AMD64_FUNCTION_ENTRY_SIZE, Headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION, directory_addresses,
    effective_virtual_size, find_directory, find_file_range, find_function_table, is_hole,
    make_room_behind_section, read_headers, widen_address_range,
};
use crate::write_struct;

/// push rbp; mov rbp, rsp. Version 1, without a handler.
pub(crate) const RECORD: [u8; 8] = [0x01, 0x04, 0x02, 0x05, 0x04, 0x03, 0x01, 0x50];

/// Where the rows end shortly in front of the end of their section in the file, but have room in memory, the sections behind
/// move back in the file.
pub(crate) fn make_room_for_row(file: &mut PEFile, free_slots: usize) -> Result<(), Error> {
    let headers = read_headers(&file.data)?;
    let Some((directory, _)) = find_table(&headers) else {
        return Ok(());
    };
    let Some(section) = find_section_that_ends_with(&headers, directory) else {
        return Ok(());
    };
    let header = &headers.sections[section];
    let used = header.virtual_size;
    let Some(end) = used.checked_add(AMD64_FUNCTION_ENTRY_SIZE as u32) else {
        return Ok(());
    };
    let ends_in_memory = largest_virtual_size(&headers, section)?;
    if used > 0 && end > header.size_of_raw_data && end <= ends_in_memory {
        // A file that can't be laid anew is as it was, and the rows are copied.
        let _ = make_room_behind_section(file, section, free_slots);
    }
    Ok(())
}

/// A row behind all others in the exception directory. Where there is no room behind them, the whole directory is copied
/// behind the payload: `RECORD`, the address and the size of the directory that was there, all rows.
pub(crate) struct NewRow {
    directory: DataDirectory,
    table: Range<usize>,
    section_with_room: Option<usize>,
}

impl NewRow {
    pub(crate) fn plan(image: &[u8]) -> Result<Option<NewRow>, Error> {
        let headers = read_headers(image)?;
        let Some((directory, table)) = find_table(&headers) else {
            return Ok(None);
        };
        if image.get(table.clone()).is_none() {
            return Ok(None);
        }
        let section_with_room = match find_section_that_ends_with(&headers, directory) {
            Some(section) if has_room(image, &headers, section, table.end)? => Some(section),
            _ => None,
        };
        Ok(Some(NewRow {
            directory,
            table,
            section_with_room,
        }))
    }

    /// Of what `write` puts behind the payload.
    pub(crate) fn size(&self) -> usize {
        match self.section_with_room {
            Some(_) => RECORD.len(),
            None => {
                let rows = self.table.len() + AMD64_FUNCTION_ENTRY_SIZE;
                RECORD.len() + size_of::<DataDirectory>() + rows
            }
        }
    }

    /// `code` lies behind every other function of the image. `end` is where the `size` bytes behind the payload are.
    pub(crate) fn write(
        &self,
        image: &mut [u8],
        code: Range<u32>,
        end: u32,
        end_in_file: usize,
    ) -> Result<(), Error> {
        let mut headers = read_headers(image)?;
        image[end_in_file..][..RECORD.len()].copy_from_slice(&RECORD);
        let row = [code.start, code.end, end];
        let size = self.directory.size + AMD64_FUNCTION_ENTRY_SIZE as u32;
        if let Some(section) = self.section_with_room {
            write_words(image, self.table.end, &row);
            resize_table(image, &mut headers, section, size);
            return Ok(());
        }
        let original = end_in_file + RECORD.len();
        let rows = original + size_of::<DataDirectory>();
        let words = [self.directory.virtual_address, self.directory.size];
        write_words(image, original, &words);
        image.copy_within(self.table.clone(), rows);
        write_words(image, rows + self.table.len(), &row);
        let virtual_address = end + (rows - end_in_file) as u32;
        set_directory(
            image,
            &mut headers,
            DataDirectory {
                virtual_address,
                size,
            },
        );
        Ok(())
    }
}

/// The row of a payload, with addresses from the payload's start. Whoever moves the payload's section in memory, as a change
/// of the file's resources may, has to move these.
#[derive(Debug, PartialEq, Eq)]
pub struct PayloadRow {
    row: [u32; 3],
    /// Where the exception directory is, if it lies behind the payload.
    table: Option<u32>,
}

impl PayloadRow {
    pub fn find(image: &[u8]) -> Option<PayloadRow> {
        let headers = read_headers(image).ok()?;
        let payload = find_payload_address(&headers)?;
        let (directory, table) = find_table(&headers)?;
        let bytes = image.get(table)?;
        let bytes = bytes.get(bytes.len().checked_sub(AMD64_FUNCTION_ENTRY_SIZE)?..)?;
        let mut row = [0; 3];
        for (index, word) in row.iter_mut().enumerate() {
            *word = u32_at(bytes, index * size_of::<u32>()).checked_sub(payload)?;
        }
        let table = directory.virtual_address.checked_sub(payload);
        Some(PayloadRow { row, table })
    }

    /// Whether anything had to change. Does not recompute the checksum.
    pub fn write(&self, image: &mut [u8]) -> Result<bool, Error> {
        if PayloadRow::find(image).as_ref() == Some(self) {
            return Ok(false);
        }
        let mut headers = read_headers(image)?;
        let payload = find_payload_address(&headers).ok_or(Error::InvalidPEFile)?;
        if let Some(offset) = self.table {
            let directory = &headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION];
            let directory = DataDirectory {
                virtual_address: payload.checked_add(offset).ok_or(Error::Overflow)?,
                size: directory.size,
            };
            set_directory(image, &mut headers, directory);
        }
        let (_, table) = find_table(&headers).ok_or(Error::InvalidPEFile)?;
        let end = table.end;
        if table.len() < AMD64_FUNCTION_ENTRY_SIZE || end > image.len() {
            return Err(Error::InvalidPEFile);
        }
        let row = self.row.map(|offset| payload.wrapping_add(offset));
        write_words(image, end - AMD64_FUNCTION_ENTRY_SIZE, &row);
        Ok(true)
    }
}

/// Takes out the row of a `.bun` section at `bun_address`.
pub(crate) fn remove_row(image: &mut [u8], bun_address: u32) -> Result<(), Error> {
    let mut headers = read_headers(image)?;
    let Some((directory, table)) = find_table(&headers) else {
        return Ok(());
    };
    if directory.virtual_address >= bun_address {
        let original = read_original_directory(image, table.start)
            .filter(|original| {
                let addresses = directory_addresses(*original);
                addresses.end <= u64::from(bun_address)
                    && find_file_range(&headers, addresses).is_some()
            })
            .ok_or(Error::SectionExists)?;
        set_directory(image, &mut headers, original);
        return Ok(());
    }
    let Some(row) = table.end.checked_sub(AMD64_FUNCTION_ENTRY_SIZE) else {
        return Ok(());
    };
    if u32_at(&image[row..], 0) < bun_address {
        return Ok(());
    }
    let section = find_section_that_ends_with(&headers, directory).ok_or(Error::SectionExists)?;
    image[row..table.end].fill(0);
    let size = directory.size - AMD64_FUNCTION_ENTRY_SIZE as u32;
    let used = effective_virtual_size(&headers.sections[section]);
    let pages = |size| align_up_u32(size, headers.optional.section_alignment);
    let is_followed_by_hole = headers.sections.get(section + 1).is_some_and(is_hole);
    if is_followed_by_hole || pages(used - AMD64_FUNCTION_ENTRY_SIZE as u32)? == pages(used)? {
        resize_table(image, &mut headers, section, size);
    } else {
        // A cut has left only the row in the last page, and Windows loads no image with a gap between two sections.
        set_directory(image, &mut headers, DataDirectory { size, ..directory });
    }
    Ok(())
}

fn read_original_directory(image: &[u8], rows: usize) -> Option<DataDirectory> {
    let start = rows.checked_sub(size_of::<DataDirectory>())?;
    let words = image.get(start..rows)?;
    Some(DataDirectory {
        virtual_address: u32_at(words, 0),
        size: u32_at(words, size_of::<u32>()),
    })
}

fn find_payload_address(headers: &Headers) -> Option<u32> {
    let mut sections = headers.sections.iter();
    let payload = sections.find(|section| is_payload_section(section))?;
    Some(payload.virtual_address)
}

fn find_table(headers: &Headers) -> Option<(DataDirectory, Range<usize>)> {
    let directory = find_directory(headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION)?;
    let table = find_function_table(headers).ok()??;
    (table.architecture == Architecture::X86_64).then_some((directory, table.file_range))
}

/// The pages of the section, and all but one of the hole that --trim has left behind it: no section may be empty.
fn largest_virtual_size(headers: &Headers, section: usize) -> Result<u32, Error> {
    let page = headers.optional.section_alignment;
    let pages = align_up_u32(effective_virtual_size(&headers.sections[section]), page)?;
    let hole = (headers.sections.get(section + 1)).filter(|next| is_hole(next));
    Ok(pages.saturating_add(hole.map_or(0, |hole| hole.virtual_size.saturating_sub(page))))
}

fn has_room(
    image: &[u8],
    headers: &Headers,
    section: usize,
    table_end: usize,
) -> Result<bool, Error> {
    let header = &headers.sections[section];
    let used = effective_virtual_size(header);
    let pages = largest_virtual_size(headers, section)?;
    let room = pages.min(header.size_of_raw_data).saturating_sub(used);
    let is_free = image
        .get(table_end..table_end + AMD64_FUNCTION_ENTRY_SIZE)
        .is_some_and(|bytes| bytes.iter().all(|byte| *byte == 0));
    Ok(is_free && room >= AMD64_FUNCTION_ENTRY_SIZE as u32)
}

fn find_section_that_ends_with(headers: &Headers, directory: DataDirectory) -> Option<usize> {
    let table = directory_addresses(directory);
    headers.sections.iter().position(|section| {
        let size = effective_virtual_size(section);
        let addresses = widen_address_range(section.virtual_address, size);
        addresses.contains(table) && addresses.end == table.end
    })
}

fn write_words(image: &mut [u8], offset: usize, words: &[u32]) {
    for (index, word) in words.iter().enumerate() {
        let start = offset + index * size_of::<u32>();
        image[start..start + size_of::<u32>()].copy_from_slice(&word.to_le_bytes());
    }
}

fn set_directory(image: &mut [u8], headers: &mut Headers, directory: DataDirectory) {
    headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION] = directory;
    let optional_offset = headers.layout.optional_header_offset;
    write_struct(&mut image[optional_offset..], &headers.optional);
}

fn resize_table(image: &mut [u8], headers: &mut Headers, section: usize, size: u32) {
    let virtual_address =
        headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION].virtual_address;
    let header = &mut headers.sections[section];
    header.virtual_size = virtual_address - header.virtual_address + size;
    let header_offset =
        headers.layout.section_headers_offset + section * size_of::<SectionHeader>();
    write_struct(&mut image[header_offset..], header);
    // Windows loads no image with a gap between two sections.
    let pages = effective_virtual_size(header).next_multiple_of(headers.optional.section_alignment);
    let end = header.virtual_address + pages;
    if let Some(hole) = (headers.sections.get_mut(section + 1)).filter(|next| is_hole(next)) {
        hole.virtual_size = (hole.virtual_address + hole.virtual_size).saturating_sub(end);
        hole.virtual_address = end;
        write_struct(
            &mut image[header_offset + size_of::<SectionHeader>()..],
            hole,
        );
    }
    let directory = DataDirectory {
        virtual_address,
        size,
    };
    set_directory(image, headers, directory);
}
