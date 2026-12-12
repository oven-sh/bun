//! Unwind information for the code in the `.bun` section. For an address in a loaded image Windows looks at the
//! exception directory of that image and at nothing else, so a table registered at run time can't do it.

use core::mem::size_of;
use core::ops::Range;

use crate::builtins::u32_at;
use crate::image::Architecture;
use crate::pe::{DataDirectory, Error, PEFile, SectionHeader, align_up_u32, is_payload_section};
use crate::pe_ranges::{
    AMD64_FUNCTION_ENTRY_SIZE, Headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION, directory_addresses,
    effective_virtual_size, find_directory, find_file_range, find_function_table,
    is_function_table, is_hole, read_headers, resize_data_of_section, widen_address_range,
};
use crate::write_struct;

/// push rbp; mov rbp, rsp. Version 1, without a handler.
pub(crate) const RECORD: [u8; 8] = [0x01, 0x04, 0x02, 0x05, 0x04, 0x03, 0x01, 0x50];

/// The file gets room for a row that has room in memory. Without a row, a table in front of a hole gives that room up.
pub(crate) fn fit_section_of_rows(
    file: &mut PEFile,
    adds_row: bool,
    free_slots: usize,
) -> Result<(), Error> {
    let headers = read_headers(&file.data)?;
    let Some((directory, table)) = find_table(&headers) else {
        return Ok(());
    };
    let Some(section) = find_section_that_ends_with(&headers, directory) else {
        return Ok(());
    };
    let header = &headers.sections[section];
    let (used, raw_size) = (effective_virtual_size(header), header.size_of_raw_data);
    let file_alignment = headers.optional.file_alignment;
    let Some(end) = used.checked_add(AMD64_FUNCTION_ENTRY_SIZE as u32) else {
        return Ok(());
    };
    let fitting_size = if !adds_row {
        match find_hole_behind(&headers, section)? {
            Some(_) => raw_size.min(align_up_u32(used, file_alignment)?),
            None => raw_size,
        }
    } else if header.virtual_size > 0
        && end > raw_size
        && end <= largest_virtual_size(&headers, section)?
        && is_free(
            &file.data,
            table.end,
            raw_size.saturating_sub(used) as usize,
        )
    {
        align_up_u32(end, file_alignment)?
    } else {
        raw_size
    };
    if fitting_size != raw_size {
        // A file that can't be laid anew is as it was, and rows without room are copied.
        let _ = resize_data_of_section(file, header.virtual_address, fitting_size, free_slots);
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
            return resize_table(image, &mut headers, section, size);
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

/// Before a template is cut: the row can be taken out only of a table that is as `NewRow::write` has left it.
pub fn remove_row_of_payload(image: &mut [u8]) -> Result<(), Error> {
    let headers = read_headers(image).ok();
    match headers.as_ref().and_then(find_payload_address) {
        Some(address) => remove_row(image, address),
        None => Ok(()),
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
    if table.end > image.len() {
        return Err(Error::InvalidPEFile);
    }
    if u32_at(&image[row..], 0) < bun_address {
        return Ok(());
    }
    let section = find_section_that_ends_with(&headers, directory).ok_or(Error::SectionExists)?;
    let size = directory.size - AMD64_FUNCTION_ENTRY_SIZE as u32;
    resize_table(image, &mut headers, section, size)?;
    image[row..table.end].fill(0);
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

fn has_room(
    image: &[u8],
    headers: &Headers,
    section: usize,
    table_end: usize,
) -> Result<bool, Error> {
    let header = &headers.sections[section];
    let used = effective_virtual_size(header);
    let end = largest_virtual_size(headers, section)?.min(header.size_of_raw_data);
    let room = end.saturating_sub(used);
    Ok(is_free(image, table_end, AMD64_FUNCTION_ENTRY_SIZE)
        && room >= AMD64_FUNCTION_ENTRY_SIZE as u32)
}

fn is_free(image: &[u8], start: usize, size: usize) -> bool {
    (image.get(start..start + size)).is_some_and(|bytes| bytes.iter().all(|byte| *byte == 0))
}

fn size_of_pages(headers: &Headers, section: &SectionHeader) -> Result<u32, Error> {
    let size = effective_virtual_size(section).max(1);
    align_up_u32(size, headers.optional.section_alignment)
}

/// Only a section that is the table and nothing else gives pages up when it is cut.
fn find_hole_behind(headers: &Headers, section: usize) -> Result<Option<SectionHeader>, Error> {
    let table = &headers.sections[section];
    let end = (table.virtual_address).checked_add(size_of_pages(headers, table)?);
    let is_behind = |next: &SectionHeader| is_hole(next) && end == Some(next.virtual_address);
    let hole = headers.sections.get(section + 1).copied().filter(is_behind);
    Ok(hole.filter(|_| is_function_table(table, headers)))
}

/// The hole keeps a page, so that it is there to take back what it gives.
fn largest_virtual_size(headers: &Headers, section: usize) -> Result<u32, Error> {
    let pages = size_of_pages(headers, &headers.sections[section])?;
    let hole = find_hole_behind(headers, section)?.map_or(0, |hole| hole.virtual_size);
    let spare = hole.saturating_sub(headers.optional.section_alignment);
    pages.checked_add(spare).ok_or(Error::Overflow)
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

fn set_section(image: &mut [u8], headers: &Headers, index: usize, section: &SectionHeader) {
    let offset = headers.layout.section_headers_offset + index * size_of::<SectionHeader>();
    write_struct(&mut image[offset..], section);
}

/// Sections touch in memory: a page comes from the hole behind the section and goes to it. Without a hole it stays.
fn resize_table(
    image: &mut [u8],
    headers: &mut Headers,
    section: usize,
    size: u32,
) -> Result<(), Error> {
    let virtual_address =
        headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION].virtual_address;
    let old = headers.sections[section];
    let new = SectionHeader {
        virtual_size: virtual_address - old.virtual_address + size,
        ..old
    };
    let (old_pages, new_pages) = (size_of_pages(headers, &old)?, size_of_pages(headers, &new)?);
    if new_pages == old_pages {
        set_section(image, headers, section, &new);
    } else if let Some(hole) = find_hole_behind(headers, section)? {
        let start = old.virtual_address.checked_add(new_pages);
        let all_pages = hole.virtual_size.checked_add(old_pages);
        let left = all_pages.and_then(|all_pages| all_pages.checked_sub(new_pages));
        let hole = SectionHeader {
            virtual_address: start.ok_or(Error::Overflow)?,
            virtual_size: left.ok_or(Error::Overflow)?,
            ..hole
        };
        set_section(image, headers, section, &new);
        set_section(image, headers, section + 1, &hole);
    }
    let directory = DataDirectory {
        virtual_address,
        size,
    };
    set_directory(image, headers, directory);
    Ok(())
}
