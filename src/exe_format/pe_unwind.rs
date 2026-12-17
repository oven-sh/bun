//! Unwind information for the code in the `.bun` section. For an address in a loaded image Windows looks at the
//! exception directory of that image and at nothing else, so a table registered at run time can't do it.

use core::mem::size_of;
use core::ops::Range;

use crate::builtins::u32_at;
use crate::image::Architecture;
use crate::pe::{DataDirectory, Error, PEFile, SectionHeader, align_up_u32, is_payload_section};
use crate::pe_ranges::{
    FunctionTable, Headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION, directory_addresses,
    effective_virtual_size, find_directory, find_file_range, find_function_table,
    function_entry_size, is_function_table, is_hole, read_headers, resize_data_of_section,
    size_of_pages, widen_address_range,
};
use crate::write_struct;

/// push rbp; mov rbp, rsp. Version 1, without a handler.
const AMD64_RECORD: [u8; 8] = [0x01, 0x04, 0x02, 0x05, 0x04, 0x03, 0x01, 0x50];

/// end_c, set_fp, save_fplr_x 16, end: https://learn.microsoft.com/en-us/cpp/build/arm64-exception-handling#function-fragments
const ARM64_CODES: [u8; 4] = [0xe5, 0xe1, 0x81, 0xe4];
/// One word of codes, no epilog and no handler. The lowest 18 bits are for the number of instructions.
const ARM64_HEADER: u32 = 1 << 27;
const ARM64_INSTRUCTION_SIZE: u32 = 4;
const ARM64_MAX_SIZE_OF_ROW: u32 = ((1 << 18) - 1) * ARM64_INSTRUCTION_SIZE;
const ARM64_RECORD_SIZE: u32 = (size_of::<u32>() + ARM64_CODES.len()) as u32;

/// How compiled code is unwound: by the frame pointer, wherever in it.
#[derive(Copy, Clone)]
pub struct CodeUnwinding {
    pub architecture: Architecture,
    pub code_size: u32,
}

impl CodeUnwinding {
    pub fn row_count(self) -> u32 {
        match self.architecture {
            Architecture::X86_64 => 1,
            Architecture::Aarch64 => self.code_size.div_ceil(ARM64_MAX_SIZE_OF_ROW).max(1),
        }
    }

    pub fn size_of_rows(self) -> usize {
        self.row_count() as usize * function_entry_size(self.architecture)
    }

    /// On arm64 the record says how much code a row covers: one for all rows but the last, and one for the last.
    pub fn records(self) -> Vec<u8> {
        match self.architecture {
            Architecture::X86_64 => AMD64_RECORD.to_vec(),
            Architecture::Aarch64 => {
                let last = self.code_size - (self.row_count() - 1) * ARM64_MAX_SIZE_OF_ROW;
                let record = |size: u32| {
                    let header = ARM64_HEADER | size.div_ceil(ARM64_INSTRUCTION_SIZE);
                    [header.to_le_bytes(), ARM64_CODES]
                };
                [record(ARM64_MAX_SIZE_OF_ROW), record(last)]
                    .as_flattened()
                    .concat()
            }
        }
    }

    /// `code`, `records`: their addresses.
    pub fn rows(self, code: u32, records: u32) -> Vec<u8> {
        let words: Vec<u32> = match self.architecture {
            Architecture::X86_64 => vec![code, code + self.code_size, records],
            Architecture::Aarch64 => {
                let last = self.row_count() - 1;
                let row = |index: u32| {
                    let record = u32::from(index == last) * ARM64_RECORD_SIZE;
                    [code + index * ARM64_MAX_SIZE_OF_ROW, records + record]
                };
                (0..=last).flat_map(row).collect()
            }
        };
        words.into_iter().flat_map(u32::to_le_bytes).collect()
    }
}

/// The file gets room for rows that have room in memory. A table in front of a hole gives up the room that it does not need.
pub(crate) fn fit_section_of_rows(
    file: &mut PEFile,
    code_size: Option<u32>,
    free_slots: usize,
) -> Result<(), Error> {
    let headers = read_headers(&file.data)?;
    let Some((directory, table)) = find_table(&headers) else {
        return Ok(());
    };
    let Some(section) = find_section_that_ends_with(&headers, directory) else {
        return Ok(());
    };
    let size_of_rows = code_size.map_or(0, |code_size| {
        let unwinding = CodeUnwinding {
            architecture: table.architecture,
            code_size,
        };
        unwinding.size_of_rows() as u32
    });
    let header = &headers.sections[section];
    let (used, raw_size) = (effective_virtual_size(header), header.size_of_raw_data);
    let Some(end_of_rows) = used.checked_add(size_of_rows) else {
        return Ok(());
    };
    let table_end = table.file_range.end;
    let padding = table_end..table_end + raw_size.saturating_sub(used) as usize;
    if header.virtual_size == 0 || !is_free(&file.data, padding) {
        return Ok(());
    }
    let end = if end_of_rows <= largest_virtual_size(&headers, section)? {
        end_of_rows
    } else {
        used
    };
    let fitting_size = align_up_u32(end, headers.optional.file_alignment)?;
    if end > raw_size || (fitting_size < raw_size && find_hole_behind(&headers, section)?.is_some())
    {
        // A file that can't be laid anew is as it was: rows without room are copied, and room without rows stays.
        let _ = resize_data_of_section(file, header.virtual_address, fitting_size, free_slots);
    }
    Ok(())
}

/// Rows behind all others in the exception directory, which is copied behind the payload where it has no room for them.
pub(crate) struct NewRows {
    unwinding: CodeUnwinding,
    directory: DataDirectory,
    table: Range<usize>,
    section_with_room: Option<usize>,
}

impl NewRows {
    pub(crate) fn plan(image: &[u8], code_size: u32) -> Result<Option<NewRows>, Error> {
        let headers = read_headers(image)?;
        let Some((directory, table)) = find_table(&headers) else {
            return Ok(None);
        };
        let unwinding = CodeUnwinding {
            architecture: table.architecture,
            code_size,
        };
        let table = table.file_range;
        if image.get(table.clone()).is_none() {
            return Ok(None);
        }
        let place = table.end..table.end + unwinding.size_of_rows();
        let section_with_room = match find_section_that_ends_with(&headers, directory) {
            Some(section) if has_room(image, &headers, section, place)? => Some(section),
            _ => None,
        };
        Ok(Some(NewRows {
            unwinding,
            directory,
            table,
            section_with_room,
        }))
    }

    /// Of what `write` puts behind the payload: the records, and with a copy the directory that was there and all rows.
    pub(crate) fn size(&self) -> usize {
        let records = self.unwinding.records().len();
        match self.section_with_room {
            Some(_) => records,
            None => {
                let rows = self.table.len() + self.unwinding.size_of_rows();
                records + size_of::<DataDirectory>() + rows
            }
        }
    }

    /// `code` lies behind every other function of the image. `end` is where the `size` bytes behind the payload are.
    pub(crate) fn write(
        &self,
        image: &mut [u8],
        code: u32,
        end: u32,
        end_in_file: usize,
    ) -> Result<(), Error> {
        let mut headers = read_headers(image)?;
        let records = self.unwinding.records();
        image[end_in_file..][..records.len()].copy_from_slice(&records);
        let new_rows = self.unwinding.rows(code, end);
        let size = self.directory.size + new_rows.len() as u32;
        if let Some(section) = self.section_with_room {
            resize_table(image, &mut headers, section, size)?;
            image[self.table.end..][..new_rows.len()].copy_from_slice(&new_rows);
            return Ok(());
        }
        let original = end_in_file + records.len();
        let rows = original + size_of::<DataDirectory>();
        write_struct(&mut image[original..], &self.directory);
        image.copy_within(self.table.clone(), rows);
        image[rows + self.table.len()..][..new_rows.len()].copy_from_slice(&new_rows);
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

/// The rows of a payload, with addresses from the payload's start. Whoever moves the payload's section in memory, as a change
/// of the file's resources may, has to move these.
#[derive(Debug, PartialEq, Eq)]
pub struct PayloadRows {
    words: Vec<u32>,
    /// Where the exception directory is, if it lies behind the payload.
    table: Option<u32>,
}

impl PayloadRows {
    pub fn find(image: &[u8]) -> Option<PayloadRows> {
        let headers = read_headers(image).ok()?;
        let payload = find_payload_address(&headers)?;
        let (directory, table) = find_table(&headers)?;
        let rows = image.get(find_rows_from(payload, image, &table)?)?;
        let words = (rows.as_chunks().0.iter())
            .map(|word| u32::from_le_bytes(*word).checked_sub(payload))
            .collect::<Option<Vec<u32>>>()?;
        let table = directory.virtual_address.checked_sub(payload);
        Some(PayloadRows { words, table })
    }

    /// Whether anything had to change. Does not recompute the checksum.
    pub fn write(&self, image: &mut [u8]) -> Result<bool, Error> {
        if PayloadRows::find(image).as_ref() == Some(self) {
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
        let words = (image.get_mut(table.file_range))
            .map(|rows| rows.as_chunks_mut().0)
            .filter(|words| words.len() >= self.words.len())
            .ok_or(Error::InvalidPEFile)?;
        for (word, offset) in words.iter_mut().rev().zip(self.words.iter().rev()) {
            *word = payload.wrapping_add(*offset).to_le_bytes();
        }
        Ok(true)
    }
}

/// Takes out the rows of a `.bun` section at `bun_address`.
pub(crate) fn remove_rows(image: &mut [u8], bun_address: u32) -> Result<(), Error> {
    let mut headers = read_headers(image)?;
    let Some((directory, table)) = find_table(&headers) else {
        return Ok(());
    };
    if directory.virtual_address >= bun_address {
        let original = read_original_directory(image, table.file_range.start)
            .filter(|original| {
                let addresses = directory_addresses(*original);
                addresses.end <= u64::from(bun_address)
                    && find_file_range(&headers, addresses).is_some()
            })
            .ok_or(Error::SectionExists)?;
        set_directory(image, &mut headers, original);
        return Ok(());
    }
    let Some(rows) = find_rows_from(bun_address, image, &table) else {
        return Ok(());
    };
    let section = find_section_that_ends_with(&headers, directory).ok_or(Error::SectionExists)?;
    let size = directory.size - rows.len() as u32;
    resize_table(image, &mut headers, section, size)?;
    image[rows].fill(0);
    Ok(())
}

/// Where the last rows lie in the file, those of the code at `address` and behind it.
fn find_rows_from(address: u32, image: &[u8], table: &FunctionTable) -> Option<Range<usize>> {
    let row_size = function_entry_size(table.architecture);
    let rows = image.get(table.file_range.clone())?.rchunks_exact(row_size);
    let count = rows.take_while(|row| u32_at(row, 0) >= address).count();
    let end = table.file_range.end;
    (count > 0).then_some(end - count * row_size..end)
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

fn find_table(headers: &Headers) -> Option<(DataDirectory, FunctionTable)> {
    let directory = find_directory(headers, IMAGE_DIRECTORY_ENTRY_EXCEPTION)?;
    Some((directory, find_function_table(headers).ok()??))
}

fn has_room(
    image: &[u8],
    headers: &Headers,
    section: usize,
    behind_table: Range<usize>,
) -> Result<bool, Error> {
    let header = &headers.sections[section];
    let end = largest_virtual_size(headers, section)?.min(header.size_of_raw_data);
    let room = end.saturating_sub(effective_virtual_size(header));
    Ok(room as usize >= behind_table.len() && is_free(image, behind_table))
}

fn is_free(image: &[u8], range: Range<usize>) -> bool {
    (image.get(range)).is_some_and(|bytes| bytes.iter().all(|byte| *byte == 0))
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
    let spare = match find_hole_behind(headers, section)? {
        Some(hole) => size_of_pages(headers, &hole)? - headers.optional.section_alignment,
        None => 0,
    };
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

fn set_directory(image: &mut [u8], headers: &mut Headers, directory: DataDirectory) {
    headers.optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION] = directory;
    let optional_offset = headers.layout.optional_header_offset;
    write_struct(&mut image[optional_offset..], &headers.optional);
}

fn set_section(image: &mut [u8], headers: &mut Headers, index: usize, section: &SectionHeader) {
    headers.sections[index] = *section;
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
        let all_pages = size_of_pages(headers, &hole)?.checked_add(old_pages);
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
