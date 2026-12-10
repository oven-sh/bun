//! Unwind information for the code in the `.bun` section. For an address in a loaded image Windows looks at the
//! exception directory of that image and at nothing else, so a table registered at run time can't do it.

use core::mem::size_of;
use core::ops::Range;

use crate::builtins::u32_at;
use crate::image::Architecture;
use crate::pe::{DataDirectory, Error, SectionHeader, align_up_u32};
use crate::pe_ranges::{
    Headers, architecture, directory_addresses, find_directory, find_file_range, read_headers,
    widen_address_range,
};
use crate::write_struct;

const IMAGE_DIRECTORY_ENTRY_EXCEPTION: usize = 3;
const ROW_SIZE: usize = 3 * size_of::<u32>();

/// push rbp; mov rbp, rsp. Version 1, without a handler.
pub(crate) const RECORD: [u8; 8] = [0x01, 0x04, 0x02, 0x05, 0x04, 0x03, 0x01, 0x50];

/// Where a row fits into the section that the exception directory ends, behind all other rows.
pub(crate) struct RoomForRow {
    section: usize,
    file_offset: usize,
    directory: DataDirectory,
}

impl RoomForRow {
    pub(crate) fn find(image: &[u8]) -> Result<Option<RoomForRow>, Error> {
        let headers = read_headers(image)?;
        let Some((directory, table)) = find_table(image, &headers) else {
            return Ok(None);
        };
        let Some(section) = find_section_that_ends_with(&headers, directory) else {
            return Ok(None);
        };
        let header = &headers.sections[section];
        let used = header.virtual_size;
        let pages = align_up_u32(used, headers.optional.section_alignment)?;
        let room = pages.min(header.size_of_raw_data);
        let is_free = image
            .get(table.end..table.end + ROW_SIZE)
            .is_some_and(|bytes| bytes.iter().all(|byte| *byte == 0));
        if !is_free || room.saturating_sub(used) < ROW_SIZE as u32 {
            return Ok(None);
        }
        Ok(Some(RoomForRow {
            section,
            file_offset: table.end,
            directory,
        }))
    }

    /// `code` lies behind every other function of the image, and `RECORD` at `record`.
    pub(crate) fn write(
        &self,
        image: &mut [u8],
        code: Range<u32>,
        record: u32,
    ) -> Result<(), Error> {
        let mut headers = read_headers(image)?;
        let row = [code.start, code.end, record];
        let row = row.map(u32::to_le_bytes);
        image[self.file_offset..][..ROW_SIZE].copy_from_slice(row.as_flattened());
        let size = self.directory.size + ROW_SIZE as u32;
        resize_table(image, &mut headers, self.section, size);
        Ok(())
    }
}

/// Takes out the row of a `.bun` section at `bun_address`.
pub(crate) fn remove_row(image: &mut [u8], bun_address: u32) -> Result<(), Error> {
    let mut headers = read_headers(image)?;
    let Some((directory, table)) = find_table(image, &headers) else {
        return Ok(());
    };
    let Some(row) = table.end.checked_sub(ROW_SIZE) else {
        return Ok(());
    };
    if directory.virtual_address >= bun_address || u32_at(&image[row..], 0) < bun_address {
        return Ok(());
    }
    let section = find_section_that_ends_with(&headers, directory).ok_or(Error::SectionExists)?;
    image[row..table.end].fill(0);
    let size = directory.size - ROW_SIZE as u32;
    resize_table(image, &mut headers, section, size);
    Ok(())
}

fn find_table(image: &[u8], headers: &Headers) -> Option<(DataDirectory, Range<usize>)> {
    if !matches!(architecture(image), Ok(Architecture::X86_64)) {
        return None;
    }
    let directory = find_directory(headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION)?;
    let table = find_file_range(headers, directory_addresses(directory))?;
    table
        .len()
        .is_multiple_of(ROW_SIZE)
        .then_some((directory, table))
}

fn find_section_that_ends_with(headers: &Headers, directory: DataDirectory) -> Option<usize> {
    let table = directory_addresses(directory);
    headers.sections.iter().position(|section| {
        let addresses = widen_address_range(section.virtual_address, section.virtual_size);
        addresses.contains(table) && addresses.end == table.end
    })
}

fn resize_table(image: &mut [u8], headers: &mut Headers, section: usize, size: u32) {
    let directory = &mut headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION];
    let header = &mut headers.sections[section];
    let table_offset = directory.virtual_address - header.virtual_address;
    header.virtual_size = table_offset + size;
    directory.size = size;
    let header_offset =
        headers.layout.section_headers_offset + section * size_of::<SectionHeader>();
    write_struct(&mut image[header_offset..], header);
    let optional_offset = headers.layout.optional_header_offset;
    write_struct(&mut image[optional_offset..], &headers.optional);
}
