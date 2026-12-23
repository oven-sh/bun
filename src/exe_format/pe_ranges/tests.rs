use super::*;
use crate::cut_model::{Contents, RemovableBytes};
use crate::elf_program_headers::tests::toy_byte;
use crate::image::ImageEditor;
use crate::pe_unwind::{CodeUnwinding, NewRows, fit_section_of_rows, remove_rows};

const PE_HEADER_OFFSET: usize = size_of::<pe::DOSHeader>();
const OPTIONAL_HEADER_OFFSET: usize = PE_HEADER_OFFSET + size_of::<PEHeader>();
const SECTION_TABLE_OFFSET: usize = OPTIONAL_HEADER_OFFSET + size_of::<OptionalHeader64>();
const PAGE: u32 = 0x1000;
const FILE_ALIGNMENT: u32 = 512;
const TOY_SIZE_OF_HEADERS: u32 = 0x400;
const TOY_MAX_CUTS: usize = 12;
const TEXT_ADDRESS: u32 = 0x1000;
const ENTRY_POINT: u32 = TEXT_ADDRESS + 0x10;
const RDATA_ADDRESS: u32 = 0x9000;
const DATA_ADDRESS: u32 = 0x11000;
const BUILTINS_ADDRESS: u32 = 0x14000;
const TRIM_TABLE_INDEX: usize = 4;
const TRIM_TABLE_ADDRESS: u32 = 0x1c000;
const RELOC_ADDRESS: u32 = 0x1e000;
const DEBUG_DIRECTORY_ADDRESS: u32 = RDATA_ADDRESS + 0x40;
const DEBUG_POINTER_ADDRESS: u32 = DEBUG_DIRECTORY_ADDRESS + DEBUG_ENTRY_POINTER_TO_RAW_DATA as u32;
const DEBUG_ENTRY_TYPE: usize = 12;
const IMAGE_DEBUG_TYPE_CODEVIEW: u32 = 2;
const CODEVIEW_ADDRESS: u32 = RDATA_ADDRESS + 0x100;
const CODEVIEW_SIZE: u32 = 24;
const CODE: u32 = 0x6000_0020;
const READ_ONLY: u32 = 0x4000_0040;
const WRITABLE: u32 = 0xc000_0040;
const IMAGE_SCN_MEM_MASK: u32 = 0xfe00_0000;
const RELOCATION_BLOCK_SIZE: u32 = 12;
const FUNCTION_TABLE_ADDRESS: u32 = RELOC_ADDRESS + PAGE;
const FUNCTION_SIZE: u32 = 16;
const RECORD_SIZE: u32 = 8;
const RECORDS_ADDRESS: u32 = RDATA_ADDRESS + 2 * PAGE;
const ARCHITECTURES: [Architecture; 2] = [Architecture::X86_64, Architecture::Aarch64];

fn toy_section(name: &[u8], virtual_size: u32, raw_size: u32, flags: u32) -> SectionHeader {
    let mut header = SectionHeader {
        virtual_size,
        size_of_raw_data: raw_size,
        characteristics: flags,
        ..read_struct(&[0; size_of::<SectionHeader>()])
    };
    header.name[..name.len()].copy_from_slice(name);
    header
}

fn edit_struct<T: bun_core::Pod>(bytes: &mut [u8], offset: usize, edit: impl FnOnce(&mut T)) {
    let mut value: T = read_struct(&bytes[offset..]);
    edit(&mut value);
    write_struct(&mut bytes[offset..], &value);
}

pub(crate) fn edit_dos_header(bytes: &mut [u8], edit: impl FnOnce(&mut pe::DOSHeader)) {
    edit_struct(bytes, 0, edit);
}

pub(crate) fn edit_pe_header(bytes: &mut [u8], edit: impl FnOnce(&mut PEHeader)) {
    edit_struct(bytes, PE_HEADER_OFFSET, edit);
}

pub(crate) fn edit_optional(bytes: &mut [u8], edit: impl FnOnce(&mut OptionalHeader64)) {
    edit_struct(bytes, OPTIONAL_HEADER_OFFSET, edit);
}

pub(crate) fn edit_section(bytes: &mut [u8], index: usize, edit: impl FnOnce(&mut SectionHeader)) {
    let offset = SECTION_TABLE_OFFSET + index * size_of::<SectionHeader>();
    edit_struct(bytes, offset, edit);
}

fn assemble_pe(machine: u16, sections: &[SectionHeader], size_of_headers: u32) -> Vec<u8> {
    let mut bytes = vec![0u8; size_of_headers as usize];
    let mut address = align_up_u32(size_of_headers, PAGE).unwrap();
    for (index, section) in sections.iter().enumerate() {
        let pointer_to_raw_data = bytes.len() as u32;
        edit_section(&mut bytes, index, |header| {
            *header = SectionHeader {
                virtual_address: address,
                pointer_to_raw_data,
                ..*section
            };
        });
        let raw_data = widen_address_range(address, section.size_of_raw_data);
        bytes.extend((raw_data.start..raw_data.end).map(toy_byte));
        address += align_up_u32(section.virtual_size, PAGE).unwrap();
    }
    edit_dos_header(&mut bytes, |header| {
        header.e_magic = 0x5a4d;
        header.e_lfanew = PE_HEADER_OFFSET as u32;
    });
    edit_pe_header(&mut bytes, |header| {
        header.signature = pe::PE_SIGNATURE;
        header.machine = machine;
        header.number_of_sections = sections.len() as u16;
        header.size_of_optional_header = size_of::<OptionalHeader64>() as u16;
    });
    edit_optional(&mut bytes, |optional| {
        optional.magic = 0x020b;
        optional.address_of_entry_point = ENTRY_POINT;
        optional.section_alignment = PAGE;
        optional.file_alignment = FILE_ALIGNMENT;
        optional.size_of_image = address;
        optional.size_of_headers = size_of_headers;
        optional.number_of_rva_and_sizes = 16;
    });
    bytes
}

fn mapped_file_range(bytes: &[u8], range: AddressRange) -> Option<Range<usize>> {
    let spans = mapped_spans(bytes).unwrap();
    let span = spans.iter().find(|span| span.addresses.contains(range))?;
    let start = (span.file_offset + (range.start - span.addresses.start)) as usize;
    Some(start..start + range.len() as usize)
}

fn read_addresses(bytes: &[u8], range: AddressRange) -> Option<&[u8]> {
    Some(&bytes[mapped_file_range(bytes, range)?])
}

fn write_at_address(bytes: &mut [u8], address: u32, value: &[u8]) {
    let addresses = widen_address_range(address, value.len() as u32);
    let range = mapped_file_range(bytes, addresses).unwrap();
    bytes[range].copy_from_slice(value);
}

fn set_debug_data_address(bytes: &mut [u8], address: u32) {
    let field = DEBUG_DIRECTORY_ADDRESS + DEBUG_ENTRY_ADDRESS_OF_RAW_DATA as u32;
    write_at_address(bytes, field, &address.to_le_bytes());
}

fn toy_relocation_blocks() -> Vec<u8> {
    let rdata_pages = (0..8).map(|page| RDATA_ADDRESS + page * PAGE);
    let data_pages = (0..3).map(|page| DATA_ADDRESS + page * PAGE);
    let mut blocks = Vec::new();
    for page in rdata_pages.chain(data_pages) {
        blocks.extend_from_slice(&page.to_le_bytes());
        blocks.extend_from_slice(&RELOCATION_BLOCK_SIZE.to_le_bytes());
        blocks.extend_from_slice(&[0x08, 0xa0, 0x10, 0xa0]);
    }
    blocks
}

fn write_toy_debug_directory(bytes: &mut [u8]) {
    let record = widen_address_range(CODEVIEW_ADDRESS, CODEVIEW_SIZE);
    let pointer = mapped_file_range(bytes, record).unwrap().start as u32;
    let mut entry = [0u8; DEBUG_DIRECTORY_ENTRY_SIZE];
    write_u32_at(&mut entry, DEBUG_ENTRY_TYPE, IMAGE_DEBUG_TYPE_CODEVIEW);
    write_u32_at(&mut entry, DEBUG_ENTRY_SIZE_OF_DATA, CODEVIEW_SIZE);
    write_u32_at(&mut entry, DEBUG_ENTRY_POINTER_TO_RAW_DATA, pointer);
    write_at_address(bytes, DEBUG_DIRECTORY_ADDRESS, &entry);
    set_debug_data_address(bytes, CODEVIEW_ADDRESS);
    write_at_address(bytes, CODEVIEW_ADDRESS, b"RSDS");
}

pub(crate) fn toy_pe(architecture: Architecture) -> Vec<u8> {
    toy_pe_with(architecture, &[])
}

fn machine_of(architecture: Architecture) -> u16 {
    match architecture {
        Architecture::X86_64 => IMAGE_FILE_MACHINE_AMD64,
        Architecture::Aarch64 => IMAGE_FILE_MACHINE_ARM64,
    }
}

fn toy_pe_with(architecture: Architecture, last_sections: &[SectionHeader]) -> Vec<u8> {
    let relocations = toy_relocation_blocks();
    let reloc_size = relocations.len() as u32;
    let mut sections = vec![
        toy_section(b".text", 8 * PAGE, 8 * PAGE, CODE),
        toy_section(b".rdata", 8 * PAGE, 8 * PAGE, READ_ONLY),
        toy_section(b".data", 2 * PAGE + 0x800, PAGE, WRITABLE),
        toy_section(b".bunblt", 8 * PAGE, 8 * PAGE, READ_ONLY),
        toy_section(b".buntrim", PAGE, PAGE, READ_ONLY),
        toy_section(b".bunfeat", PAGE, PAGE, READ_ONLY),
        toy_section(b".reloc", reloc_size, FILE_ALIGNMENT, READ_ONLY),
    ];
    sections.extend_from_slice(last_sections);
    let mut bytes = assemble_pe(machine_of(architecture), &sections, TOY_SIZE_OF_HEADERS);
    write_toy_debug_directory(&mut bytes);
    write_at_address(&mut bytes, RELOC_ADDRESS, &relocations);
    edit_optional(&mut bytes, |optional| {
        optional.data_directories[IMAGE_DIRECTORY_ENTRY_DEBUG] = DataDirectory {
            virtual_address: DEBUG_DIRECTORY_ADDRESS,
            size: DEBUG_DIRECTORY_ENTRY_SIZE as u32,
        };
        optional.data_directories[IMAGE_DIRECTORY_ENTRY_BASERELOC] = DataDirectory {
            virtual_address: RELOC_ADDRESS,
            size: reloc_size,
        };
    });
    bytes
}

fn toy() -> Vec<u8> {
    toy_pe(Architecture::X86_64)
}

fn edited_toy(edit: impl FnOnce(&mut Vec<u8>)) -> Vec<u8> {
    let mut bytes = toy();
    edit(&mut bytes);
    bytes
}

fn toy_with_sections(count: usize, size_of_headers: u32) -> Vec<u8> {
    let sections = vec![toy_section(b".s", 3 * PAGE, 3 * PAGE, CODE); count];
    assemble_pe(IMAGE_FILE_MACHINE_AMD64, &sections, size_of_headers)
}

/// Moves the table of sections back, so that only that many slots are free in front of the first section.
fn with_free_slots(mut bytes: Vec<u8>, free_slots: usize) -> Vec<u8> {
    let count = headers(&bytes).sections.len();
    let table = SECTION_TABLE_OFFSET..SECTION_TABLE_OFFSET + count * size_of::<SectionHeader>();
    let start = PAGE as usize - (count + free_slots) * size_of::<SectionHeader>();
    bytes.copy_within(table, start);
    edit_pe_header(&mut bytes, |header| {
        header.size_of_optional_header += (start - SECTION_TABLE_OFFSET) as u16;
    });
    bytes
}

fn headers(bytes: &[u8]) -> Headers {
    read_headers(bytes).unwrap()
}

fn cut(start: u32, end: u32) -> AddressRange {
    widen_address_range(start, end - start)
}

fn page_cut(address: u32) -> AddressRange {
    cut(address, address + PAGE)
}

fn relocation_addresses(bytes: &[u8]) -> AddressRange {
    let directories = headers(bytes).optional.data_directories;
    directory_addresses(directories[IMAGE_DIRECTORY_ENTRY_BASERELOC])
}

fn relocation_pages(bytes: &[u8]) -> Vec<u32> {
    let blocks = read_addresses(bytes, relocation_addresses(bytes)).unwrap();
    let mut pages = Vec::new();
    let mut offset = 0;
    while offset < blocks.len() {
        pages.push(u32_at(blocks, offset));
        offset += u32_at(blocks, offset + 4) as usize;
    }
    pages
}

fn assert_retained_bytes(original: &[u8], trimmed: &[u8], cuts: &[AddressRange]) {
    let mut skipped = cuts.to_vec();
    skipped.push(widen_address_range(DEBUG_POINTER_ADDRESS, 4));
    skipped.push(page_cut(RELOC_ADDRESS));
    skipped.sort_by_key(|range| range.start);
    for span in mapped_spans(original).unwrap() {
        for piece in subtract_cuts(span.addresses, &skipped) {
            let expected = read_addresses(original, piece);
            assert!(expected.is_some());
            assert!(read_addresses(trimmed, piece) == expected, "{piece:#x?}");
        }
    }
    for span in mapped_spans(trimmed).unwrap() {
        assert!(!overlaps_cut(span.addresses, cuts));
    }
}

fn assert_section_table(original: &[u8], trimmed: &[u8], cuts: &[AddressRange]) {
    let old = headers(original);
    let new = headers(trimmed);
    assert!(check(trimmed, &new).is_ok());
    let first_address = old.sections[0].virtual_address;
    assert_eq!({ new.sections[0].virtual_address }, first_address);
    let size_of_image = old.optional.size_of_image;
    assert_eq!({ new.optional.size_of_image }, size_of_image);
    let last = new.sections.last().unwrap();
    let last_size = align_up_u32(effective_virtual_size(last), PAGE).unwrap();
    assert_eq!(last.virtual_address + last_size, size_of_image);
    assert_eq!({ new.optional.address_of_entry_point }, ENTRY_POINT);

    assert_eq!(
        merge_ranges(hole_addresses(trimmed)),
        merge_ranges(cuts.to_vec())
    );
    let mut raw_data_end = new.optional.size_of_headers;
    for section in &new.sections {
        let pointer = section.pointer_to_raw_data;
        if section.name == REMOVED_SECTION_NAME {
            assert_eq!((pointer, { section.size_of_raw_data }), (0, 0));
            assert_eq!(
                section.characteristics & IMAGE_SCN_MEM_MASK,
                IMAGE_SCN_MEM_READ
            );
        } else if section.size_of_raw_data > 0 {
            assert!(pointer.is_multiple_of(FILE_ALIGNMENT));
            assert!(pointer >= raw_data_end);
            raw_data_end = pointer + section.size_of_raw_data;
        }
    }
    assert_eq!(raw_data_end as usize, trimmed.len());
}

fn assert_relocations(original: &[u8], trimmed: &[u8], cuts: &[AddressRange]) {
    let mut expected = relocation_pages(original);
    expected.retain(|page| !is_address_in_cut(*page, cuts));
    assert_eq!(relocation_pages(trimmed), expected);

    let old_extent = read_addresses(trimmed, relocation_addresses(original)).unwrap();
    let retained_size = relocation_addresses(trimmed).len() as usize;
    assert!(old_extent[retained_size..].iter().all(|byte| *byte == 0));
}

fn remove_and_verify(original: &[u8], cuts: &[AddressRange]) -> Vec<u8> {
    let mut trimmed = original.to_vec();
    remove_ranges(&mut trimmed, cuts, &[]).unwrap();
    assert_retained_bytes(original, &trimmed, cuts);
    assert_section_table(original, &trimmed, cuts);
    assert_relocations(original, &trimmed, cuts);

    let field = read_addresses(&trimmed, widen_address_range(DEBUG_POINTER_ADDRESS, 4));
    let pointer = u32_at(field.unwrap(), 0) as usize;
    assert_eq!(&trimmed[pointer..pointer + 4], b"RSDS");

    let mut file = PEFile::init(&trimmed).unwrap();
    file.recompute_pe_checksum().unwrap();
    assert!(file.data == trimmed);
    file.add_bun_section(b"x", None).unwrap();
    trimmed
}

fn assert_image_error(original: &[u8], cuts: &[AddressRange], expected: ImageError) {
    let mut bytes = original.to_vec();
    let result = remove_ranges(&mut bytes, cuts, &[]);
    assert!(
        matches!(result, Err(Error::Image(error)) if error == expected),
        "expected {expected:?}, got {result:?}",
    );
    assert!(!bytes.is_empty());
}

fn assert_no_cuts(bytes: &[u8], reason: NoCutReason) {
    let model = cut_model(bytes);
    assert_eq!(
        model,
        CutModel::without_cuts(ExecutableFormat::Pe, MIN_CUT_ALIGNMENT, reason)
    );
    assert_eq!(model.max_cuts(), 0);
}

fn is_cuttable(bytes: &[u8], cut: AddressRange) -> bool {
    let spans = cut_model(bytes).cuttable_spans;
    spans.iter().any(|span| span.contains(cut))
}

#[test]
fn reads_toy_headers() {
    assert_eq!(architecture(&toy()).unwrap(), Architecture::X86_64);
    let aarch64 = toy_pe(Architecture::Aarch64);
    assert_eq!(architecture(&aarch64).unwrap(), Architecture::Aarch64);
    let x86 = edited_toy(|bytes| edit_pe_header(bytes, |header| header.machine = 0x014c));
    assert!(matches!(
        architecture(&x86),
        Err(Error::Image(ImageError::UnrecognizedExecutable))
    ));

    let spans = mapped_spans(&toy()).unwrap();
    assert_eq!(spans.len(), 7);
    assert_eq!(spans[0].addresses, cut(TEXT_ADDRESS, RDATA_ADDRESS));
    assert_eq!(spans[0].file_offset, u64::from(TOY_SIZE_OF_HEADERS));
    assert_eq!(spans[2].addresses, page_cut(DATA_ADDRESS));
    assert_eq!(spans[3].addresses.start, u64::from(BUILTINS_ADDRESS));
    assert_eq!(spans[6].addresses, relocation_addresses(&toy()));
    let model = cut_model(&toy());
    assert_eq!(model.format, ExecutableFormat::Pe);
    assert_eq!(model.alignment, 4096);
    assert_eq!(model.capacity, CutCapacity::Cuts(TOY_MAX_CUTS));

    let no_virtual_size = edited_toy(|bytes| {
        edit_section(bytes, TRIM_TABLE_INDEX, |section| section.virtual_size = 0);
    });
    assert_eq!(mapped_spans(&no_virtual_size).unwrap(), spans);
    assert_eq!(cut_model(&no_virtual_size), model);
}

#[test]
fn cuttable_spans_leave_out_required_data_and_writable_sections() {
    let debug_directory_end = DEBUG_DIRECTORY_ADDRESS + DEBUG_DIRECTORY_ENTRY_SIZE as u32;
    let expected = [
        cut(TEXT_ADDRESS, ENTRY_POINT),
        cut(ENTRY_POINT + 1, RDATA_ADDRESS),
        cut(RDATA_ADDRESS, DEBUG_DIRECTORY_ADDRESS),
        cut(debug_directory_end, CODEVIEW_ADDRESS),
        cut(CODEVIEW_ADDRESS + CODEVIEW_SIZE, DATA_ADDRESS),
        cut(BUILTINS_ADDRESS, TRIM_TABLE_ADDRESS),
        page_cut(TRIM_TABLE_ADDRESS),
        page_cut(TRIM_TABLE_ADDRESS + PAGE),
    ];
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        assert_eq!(cut_model(&toy_pe(architecture)).cuttable_spans, expected);
    }
}

#[test]
fn cuttable_spans_hold_every_removable_page_of_read_only_sections() {
    let original = toy();
    let spans = cut_model(&original).cuttable_spans;
    let writable = cut(DATA_ADDRESS, BUILTINS_ADDRESS);
    for address in (TEXT_ADDRESS..=RELOC_ADDRESS).step_by(PAGE as usize) {
        let page = page_cut(address);
        let is_cuttable = spans.iter().any(|span| span.contains(page));
        let is_removable = remove_ranges(&mut original.clone(), &[page], &[]).is_ok();
        assert_eq!(
            is_cuttable,
            is_removable && !writable.contains(page),
            "{page:#x?}"
        );
    }
}

#[test]
fn cut_alignment_follows_section_alignment() {
    let sections = [toy_section(b".s", 4 * PAGE, 4 * PAGE, READ_ONLY); 2];
    let with_section_alignment = |alignment: u32| {
        let mut bytes = assemble_pe(IMAGE_FILE_MACHINE_AMD64, &sections, PAGE);
        edit_optional(&mut bytes, |optional| {
            optional.section_alignment = alignment
        });
        bytes
    };
    let alignments = [(FILE_ALIGNMENT, PAGE), (PAGE, PAGE), (2 * PAGE, 2 * PAGE)];
    for (section_alignment, expected) in alignments {
        let model = cut_model(&with_section_alignment(section_alignment));
        assert_eq!(model.alignment, u64::from(expected));
        assert!(model.max_cuts() > 0);
    }
}

#[test]
fn cut_in_middle_of_text() {
    assert!(is_cuttable(&toy(), cut(0x3000, 0x5000)));
    let trimmed = remove_and_verify(&toy(), &[cut(0x3000, 0x5000)]);
    let sections = headers(&trimmed).sections;
    assert_eq!(sections.len(), 9);
    assert_eq!(sections[0].name, *b".text\0\0\0");
    assert_eq!({ sections[0].virtual_address }, TEXT_ADDRESS);
    assert_eq!(sections[1].name, REMOVED_SECTION_NAME);
    assert_eq!(sections[2].name, *b".text\0\0\0");
    assert_eq!({ sections[2].characteristics }, CODE);
}

#[test]
fn cut_at_end_of_text() {
    let trimmed = remove_and_verify(&toy(), &[cut(0x7000, RDATA_ADDRESS)]);
    assert_eq!(headers(&trimmed).sections.len(), 8);
}

#[test]
fn two_cuts_in_rdata() {
    let cuts = [cut(0xa000, 0xb000), cut(0xd000, 0xf000)];
    let trimmed = remove_and_verify(&toy(), &cuts);
    assert_eq!(relocation_pages(&trimmed).len(), 8);
}

#[test]
fn hole_in_read_only_data_takes_no_section_of_its_own() {
    let original = toy();
    let end = cut(0xf000, DATA_ADDRESS);
    let cuts = [cut(0xa000, 0xb000), cut(0xd000, 0xe000), end];
    let trimmed = remove_and_verify(&original, &cuts);
    let sections = headers(&trimmed).sections;
    assert_eq!(sections.len(), 7 + 2);
    let pieces = [(0x9000, 2, 1), (0xb000, 3, 2), (0xe000, 3, 1)];
    for (piece, (address, pages, pages_in_file)) in sections[1..4].iter().zip(pieces) {
        assert_eq!(piece.name, *b".rdata\0\0");
        assert_eq!({ piece.characteristics }, READ_ONLY);
        assert_eq!({ piece.virtual_address }, address);
        assert_eq!({ piece.virtual_size }, pages * PAGE);
        assert_eq!({ piece.size_of_raw_data }, pages_in_file * PAGE);
    }
    let model = cut_model(&original);
    let slots = |cuts: &[AddressRange]| cuts.iter().map(|cut| model.slots_for(*cut)).sum::<isize>();
    assert_eq!(slots(&cuts), 2);
    assert_eq!(slots(&[end]), 0);

    // Where a piece goes whole, the one in front goes on over it too.
    let mut without_piece = trimmed.clone();
    remove_ranges(&mut without_piece, &[cut(0xb000, 0xd000)], &[]).unwrap();
    let all = [cut(0xa000, 0xe000), end];
    assert_section_table(&original, &without_piece, &all);
    assert_eq!(headers(&without_piece).sections.len(), 7 + 1);

    // All of it goes back.
    let mut filled = trimmed.clone();
    fill_holes(&mut filled, &[]).unwrap();
    assert!(section_table(&filled) == section_table(&original));
    // The relocations of what was cut stay away.
    let [first, second, third] = cuts;
    let changed = [first, second, third, page_cut(RELOC_ADDRESS)];
    assert_same_bytes_outside(&original, &filled, &changed);
    let mut partly_filled = trimmed;
    fill_holes(&mut partly_filled, &[cut(0xd800, 0xd810)]).unwrap();
    assert_eq!(hole_addresses(&partly_filled), [cuts[1]]);
}

#[test]
fn cuts_in_text_and_rdata() {
    let original = toy();
    let cuts = [cut(0x2000, 0x4000), page_cut(0x6000), cut(0xc000, 0xe000)];
    let trimmed = remove_and_verify(&original, &cuts);
    assert_eq!(original.len() - trimmed.len(), 5 * PAGE as usize);
}

#[test]
fn cut_of_all_raw_data_leaves_zero_filled_piece() {
    assert!(!is_cuttable(&toy(), page_cut(DATA_ADDRESS)));
    let trimmed = remove_and_verify(&toy(), &[page_cut(DATA_ADDRESS)]);
    let piece = headers(&trimmed).sections[3];
    assert_eq!(piece.name, *b".data\0\0\0");
    assert_eq!({ piece.virtual_address }, DATA_ADDRESS + PAGE);
    assert_eq!({ piece.virtual_size }, PAGE + 0x800);
    assert_eq!({ piece.size_of_raw_data }, 0);
    assert_eq!({ piece.pointer_to_raw_data }, 0);
    assert_eq!({ piece.characteristics }, WRITABLE);
}

#[test]
fn twelve_cuts_grow_section_table() {
    let text = (1..8)
        .step_by(2)
        .map(|page| page_cut(TEXT_ADDRESS + page * PAGE));
    let rdata = (1..8)
        .step_by(2)
        .map(|page| page_cut(RDATA_ADDRESS + page * PAGE));
    let builtins = (0..8)
        .step_by(2)
        .map(|page| page_cut(BUILTINS_ADDRESS + page * PAGE));
    let cuts: Vec<AddressRange> = text.chain(rdata).chain(builtins).collect();
    assert_eq!(cuts.len(), 12);
    let trimmed = remove_and_verify(&toy(), &cuts);
    assert_eq!({ headers(&trimmed).optional.size_of_headers }, 0x600);
}

#[test]
fn certificate_table_is_stripped() {
    let mut original = toy();
    let certificate_table = DataDirectory {
        virtual_address: original.len() as u32,
        size: 16,
    };
    original.extend_from_slice(&[0xcc; 16]);
    edit_optional(&mut original, |optional| {
        optional.data_directories[IMAGE_DIRECTORY_ENTRY_SECURITY] = certificate_table;
    });
    assert_eq!(
        cut_model(&original).capacity,
        CutCapacity::Cuts(TOY_MAX_CUTS)
    );
    let trimmed = remove_and_verify(&original, &[cut(0x3000, 0x5000)]);
    let directory = headers(&trimmed).optional.data_directories[IMAGE_DIRECTORY_ENTRY_SECURITY];
    assert_eq!(({ directory.virtual_address }, { directory.size }), (0, 0));
}

#[test]
fn cut_over_required_data_fails() {
    let assert_required = |bytes: &[u8], cut: AddressRange| {
        assert_image_error(bytes, &[cut], ImageError::CutHoldsHeaders);
        assert!(!is_cuttable(bytes, cut));
    };
    assert_required(&toy(), page_cut(TEXT_ADDRESS));
    assert_required(&toy(), page_cut(RELOC_ADDRESS));
    assert!(is_cuttable(&toy(), page_cut(RDATA_ADDRESS + PAGE)));

    let moved_record = edited_toy(|bytes| {
        set_debug_data_address(bytes, CODEVIEW_ADDRESS + PAGE);
    });
    assert_required(&moved_record, page_cut(RDATA_ADDRESS));
    assert_required(&moved_record, page_cut(RDATA_ADDRESS + PAGE));
}

#[test]
fn unusable_file_allows_no_cuts() {
    let symbol_table = edited_toy(|bytes| {
        edit_pe_header(bytes, |header| header.pointer_to_symbol_table = 0x400);
    });
    let overlay = edited_toy(|bytes| bytes.extend_from_slice(&[0; 16]));
    let gap = edited_toy(|bytes| {
        edit_section(bytes, 0, |section| section.virtual_size = 7 * PAGE);
    });
    let overlapping_raw_data = edited_toy(|bytes| {
        edit_section(bytes, 1, |section| section.pointer_to_raw_data -= 512);
    });
    let unmapped_debug_data = edited_toy(|bytes| set_debug_data_address(bytes, 0));
    let zero_filled_debug_data = edited_toy(|bytes| {
        set_debug_data_address(bytes, DATA_ADDRESS + PAGE);
    });
    let headers_over_first_section = edited_toy(|bytes| {
        edit_optional(bytes, |optional| {
            optional.size_of_headers = TEXT_ADDRESS + FILE_ALIGNMENT
        });
    });
    let unaligned_header_room = edited_toy(|bytes| {
        edit_optional(bytes, |optional| optional.file_alignment = 2 * TEXT_ADDRESS);
    });
    for bytes in [
        symbol_table,
        overlay,
        gap,
        overlapping_raw_data,
        unmapped_debug_data,
        zero_filled_debug_data,
        headers_over_first_section,
        unaligned_header_room,
    ] {
        assert_no_cuts(&bytes, NoCutReason::HeadersUnreadable);
        assert_image_error(&bytes, &[cut(0x3000, 0x5000)], ImageError::MalformedHeaders);
    }
}

#[test]
fn unreadable_headers_allow_no_cuts() {
    let no_signature = edited_toy(|bytes| edit_pe_header(bytes, |header| header.signature = 0));
    let no_sections = edited_toy(|bytes| {
        edit_pe_header(bytes, |header| header.number_of_sections = 0);
    });
    for bytes in [
        &toy()[..PE_HEADER_OFFSET - 1],
        &no_signature[..],
        &no_sections[..],
    ] {
        assert_no_cuts(bytes, NoCutReason::HeadersUnreadable);
    }
}

#[test]
fn full_section_table_allows_no_cuts() {
    let full = toy_with_sections(95, 0x1200);
    assert!(check(&full, &headers(&full)).is_ok());
    assert_no_cuts(&full, NoCutReason::HeaderRoomExhausted);
    for count in [30, 31, 32, 33] {
        assert_no_cuts(
            &toy_with_sections(count, PAGE),
            NoCutReason::HeaderRoomExhausted,
        );
    }
    let almost_full = toy_with_sections(29, PAGE);
    assert_eq!(cut_model(&almost_full).capacity, CutCapacity::Cuts(1));
}

#[test]
fn payload_moves_data_where_the_file_has_no_room_for_its_header() {
    let slots_in_file =
        (TOY_SIZE_OF_HEADERS as usize - SECTION_TABLE_OFFSET) / size_of::<SectionHeader>();
    let mut sections = headers(&toy()).sections;
    let filler = toy_section(b".more", PAGE, FILE_ALIGNMENT, READ_ONLY);
    sections.splice(6..6, vec![filler; slots_in_file - sections.len()]);
    let mut original = assemble_pe(IMAGE_FILE_MACHINE_AMD64, &sections, TOY_SIZE_OF_HEADERS);
    write_toy_debug_directory(&mut original);
    edit_optional(&mut original, |optional| {
        optional.data_directories[IMAGE_DIRECTORY_ENTRY_DEBUG] = DataDirectory {
            virtual_address: DEBUG_DIRECTORY_ADDRESS,
            size: DEBUG_DIRECTORY_ENTRY_SIZE as u32,
        };
    });
    assert_eq!(headers(&original).sections.len(), slots_in_file);

    let mut file = PEFile::init(&original).unwrap();
    file.add_bun_section(b"payload", None).unwrap();
    let with_payload = file.data;
    let new = headers(&with_payload);
    assert!(check(&with_payload, &new).is_ok());
    assert_eq!(new.sections.len(), slots_in_file + 1);
    assert_eq!(
        { new.optional.size_of_headers },
        TOY_SIZE_OF_HEADERS + FILE_ALIGNMENT
    );
    assert_eq!(
        { new.sections[0].pointer_to_raw_data },
        TOY_SIZE_OF_HEADERS + FILE_ALIGNMENT
    );
    assert_retained_bytes(&original, &with_payload, &[]);
    let field = read_addresses(&with_payload, widen_address_range(DEBUG_POINTER_ADDRESS, 4));
    let pointer = u32_at(field.unwrap(), 0) as usize;
    assert_eq!(&with_payload[pointer..pointer + 4], b"RSDS");
    let payload = new.sections.last().unwrap();
    assert_eq!(payload.name, *b".bun\0\0\0\0");
    let start = payload.pointer_to_raw_data as usize;
    assert_eq!(&with_payload[start + 8..start + 15], b"payload");

    // A table that reaches the address of the first section has no slot to give.
    let full = toy_with_sections(94, PAGE);
    let mut file = PEFile::init(&full).unwrap();
    assert_eq!(
        file.add_bun_section(b"payload", None).err(),
        Some(pe::Error::InsufficientHeaderSpace)
    );
}

fn write_program(template: &[u8], payload: &[u8], code: Option<Range<u64>>) -> Vec<u8> {
    let mut file = PEFile::init(template).unwrap();
    file.add_bun_section(payload, code).unwrap();
    file.data
}

fn create_program(page_count: u32) -> Vec<u8> {
    (0..page_count * PAGE - 100)
        .map(|index| (index / 64) as u8)
        .collect()
}

fn pages_of_payload(start: u32, end: u32) -> Range<u64> {
    u64::from(start * PAGE - 8)..u64::from(end * PAGE - 8)
}

/// The payload as it is at run time, behind its length, and its sections.
fn read_payload(bytes: &[u8]) -> (Vec<u8>, Vec<SectionHeader>) {
    let headers = headers(bytes);
    let mut sections = headers.sections;
    sections.retain(pe::is_payload_section);
    let mut contents = Vec::new();
    let mut end = sections[0].virtual_address;
    for section in &sections {
        assert_eq!({ section.virtual_address }, end);
        end += section.virtual_size;
        let start = section.pointer_to_raw_data as usize;
        contents.extend_from_slice(&bytes[start..start + section.virtual_size as usize]);
    }
    assert_eq!(
        { headers.optional.size_of_image },
        end.next_multiple_of(PAGE)
    );
    let length = u64::from_le_bytes(*contents.first_chunk().unwrap()) as usize;
    assert_eq!(contents.len(), length + 8);
    (contents[8..].to_vec(), sections)
}

const READ_AND_EXECUTE: u32 = 0x6000_0000;

/// The pages of the payload that are executable.
fn find_executable_pages(sections: &[SectionHeader]) -> Vec<Range<u32>> {
    let start = sections[0].virtual_address;
    let is_executable = |section: &&SectionHeader| {
        let access = section.characteristics & IMAGE_SCN_MEM_MASK;
        access & READ_AND_EXECUTE == READ_AND_EXECUTE
    };
    let range = |section: &SectionHeader| {
        let first = section.virtual_address - start;
        first / PAGE..(first + section.virtual_size).div_ceil(PAGE)
    };
    sections.iter().filter(is_executable).map(range).collect()
}

#[test]
fn only_the_pages_that_hold_code_are_executable() {
    let program = create_program(7);
    for architecture in ARCHITECTURES {
        let template = toy_pe(architecture);
        let written = write_program(&template, &program, Some(pages_of_payload(2, 5)));
        assert!(check(&written, &headers(&written)).is_ok());
        let (payload, sections) = read_payload(&written);
        assert!(payload == program);
        let described: Vec<([u8; 8], u32)> = sections
            .iter()
            .map(|section| (section.name, section.characteristics))
            .collect();
        assert_eq!(
            described,
            [
                (*b".bundata", READ_ONLY),
                (*b".buncode", CODE),
                (*b".bundata", READ_ONLY),
            ]
        );
        assert_eq!(find_executable_pages(&sections), [2..5]);

        let without_code = write_program(&template, &program, None);
        let (payload, sections) = read_payload(&without_code);
        assert!(payload == program);
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].name, *b".bun\0\0\0\0");
        assert_eq!({ sections[0].characteristics }, READ_ONLY);
        assert_eq!(written.len(), without_code.len());
    }
}

#[test]
fn pages_that_hold_code_and_data_are_executable() {
    let program = create_program(6);
    let write = |code: Range<u64>| {
        let (payload, sections) = read_payload(&write_program(&toy(), &program, Some(code)));
        assert!(payload == program);
        find_executable_pages(&sections)
    };
    let page = u64::from(PAGE);
    assert_eq!(write(page + 100..3 * page + 100), [1..4]);
    assert_eq!(write(4 * page - 8..program.len() as u64), [4..6]);
    assert_eq!(write(100..200), [0..6]);
}

#[test]
fn file_without_room_for_sections_has_one_executable_section() {
    let program = create_program(6);
    let with_sections = |count| toy_with_sections(count, PAGE);
    for (template, payload_sections) in [
        (with_sections(29), 3),
        (with_sections(30), 1),
        (with_sections(31), 1),
        (with_sections(32), 1),
        (with_sections(93), 1),
        (with_free_slots(with_sections(10), 3), 3),
        (with_free_slots(with_sections(10), 2), 1),
    ] {
        let written = write_program(&template, &program, Some(pages_of_payload(2, 3)));
        let (payload, sections) = read_payload(&written);
        assert!(payload == program);
        assert_eq!(sections.len(), payload_sections);
        let executable = if payload_sections == 1 { 0..6 } else { 2..3 };
        assert_eq!(find_executable_pages(&sections), [executable]);
    }
}

#[test]
fn trimmed_executable_has_no_more_sections_than_detours_handles() {
    let program = create_program(6);
    for (section_count, code) in [
        (11, None),
        (12, None),
        (11, Some(pages_of_payload(2, 3))),
        (12, Some(pages_of_payload(2, 3))),
    ] {
        let sections = vec![toy_section(b".s", 9 * PAGE, 9 * PAGE, CODE); section_count as usize];
        let original = assemble_pe(IMAGE_FILE_MACHINE_AMD64, &sections, PAGE);
        let wanted: Vec<RemovableBytes> = (0..section_count)
            .map(|index| {
                let start = (9 * index + 4) * PAGE;
                RemovableBytes {
                    range: cut(start, start + (1 + index % 5) * PAGE),
                    contents: Contents::Data,
                    can_be_cut: true,
                    can_be_filled: true,
                }
            })
            .collect();

        let mut trimmed = original.clone();
        let mut editor = ImageEditor::open(&mut trimmed).unwrap();
        if code.is_some() {
            editor.keep_room_for_code();
        }
        let cuts = editor.cut_model().choose(&wanted).cuts;
        editor.remove_ranges(&cuts, &[]).unwrap();
        let (chosen, given_up): (Vec<AddressRange>, Vec<AddressRange>) =
            (wanted.iter().map(|item| item.range)).partition(|range| cuts.contains(range));
        assert_eq!(chosen, cuts);
        let smallest_chosen = chosen.iter().map(|cut| cut.len()).min().unwrap();
        assert!(!given_up.is_empty());
        assert!(given_up.iter().all(|range| range.len() <= smallest_chosen));

        let has_code = code.is_some();
        let written = write_program(&trimmed, &program, code);
        let new = headers(&written);
        assert!(check(&written, &new).is_ok());
        // A cut takes two slots.
        let unused_slots = (section_count as usize + 1) % 2;
        assert_eq!(new.sections.len(), MAX_SECTIONS_FOR_DETOURS - unused_slots);
        assert_retained_bytes(&original, &written, &cuts);
        let (payload, payload_sections) = read_payload(&written);
        assert!(payload == program);
        assert_eq!(payload_sections.len(), if has_code { 3 } else { 1 });
    }
}

#[test]
fn file_with_more_sections_than_detours_handles_gets_none_from_a_cut() {
    let original = toy_with_sections(40, PAGE);
    assert_image_error(&original, &[page_cut(5 * PAGE)], ImageError::TooManyCuts);
    let mut trimmed = original.clone();
    let mut editor = ImageEditor::open(&mut trimmed).unwrap();
    let plan = editor.cut_model().choose(&[RemovableBytes {
        range: page_cut(5 * PAGE),
        contents: Contents::Data,
        can_be_cut: true,
        can_be_filled: true,
    }]);
    assert!(plan.cuts.is_empty());
    editor.remove_ranges(&plan.cuts, &plan.fills).unwrap();
    assert_eq!(headers(&trimmed).sections.len(), 40);
    let written = write_program(&trimmed, b"payload", None);
    assert!(check(&written, &headers(&written)).is_ok());
    assert_eq!(headers(&written).sections.len(), 41);
}

#[test]
fn cuts_leave_room_for_the_sections_of_code() {
    let mut template = toy();
    let mut editor = ImageEditor::open(&mut template).unwrap();
    let max_cuts = editor.cut_model().max_cuts();
    editor.keep_room_for_code();
    assert_eq!(
        editor.cut_model().max_cuts(),
        max_cuts - 2 / SLOTS_FOR_A_CUT
    );
}

#[test]
fn executable_with_code_is_a_template() {
    let (large, small) = (create_program(9), create_program(4));
    let template = toy();
    let write_large =
        |template: &[u8]| write_program(template, &large, Some(pages_of_payload(3, 8)));
    let write_small = |template: &[u8], code| write_program(template, &small, code);
    let first = write_large(&template);
    let code = Some(pages_of_payload(1, 2));
    assert!(write_small(&first, code.clone()) == write_small(&template, code));
    assert!(write_small(&first, None) == write_small(&template, None));
    assert!(write_large(&write_small(&first, None)) == first);

    // The sections of its payload are replaced.
    let section_count = headers(&template).sections.len();
    let mut executable = template;
    for _ in 0..4 {
        executable = write_large(&executable);
        assert_eq!(headers(&executable).sections.len(), section_count + 3);
        executable = write_small(&executable, None);
        assert_eq!(headers(&executable).sections.len(), section_count + 1);
        executable = write_small(&executable, Some(pages_of_payload(1, 2)));
        assert_eq!(headers(&executable).sections.len(), section_count + 3);
    }

    // It can be cut too.
    let trimmed = remove_and_verify(&first, &[cut(0x3000, 0x5000)]);
    assert!(read_payload(&trimmed).0 == large);
}

#[test]
fn file_that_was_cut_is_cut_again_beside_its_holes() {
    let original = toy();
    let once = remove_and_verify(&original, &[cut(0x3000, 0x5000), cut(0xb000, 0xc000)]);
    assert_eq!(headers(&once).sections.len(), 7 + 3);

    let model = cut_model(&once);
    // In front of a hole, behind one, a whole piece between a hole and the next section, and a cut that stands alone.
    assert_eq!(model.slots_for(cut(0x2000, 0x3000)), 0);
    assert_eq!(model.slots_for(cut(0x5000, 0x6000)), 0);
    assert_eq!(model.slots_for(cut(0x5000, RDATA_ADDRESS)), -1);
    assert_eq!(model.slots_for(cut(0x6000, 0x7000)), 2);
    assert_eq!(model.slots_for(cut(0x7000, RDATA_ADDRESS)), 1);
    // The same in read-only data, and the start of a section.
    assert_eq!(model.slots_for(cut(0xa000, 0xb000)), 0);
    assert_eq!(model.slots_for(cut(0xc000, 0xd000)), 0);
    assert_eq!(model.slots_for(cut(0xc000, DATA_ADDRESS)), -1);
    assert_eq!(model.slots_for(cut(0xd000, 0xe000)), 1);
    assert_eq!(model.slots_for(cut(0xe000, DATA_ADDRESS)), 0);
    assert_eq!(model.slots_for(page_cut(BUILTINS_ADDRESS)), 1);

    let again = [
        cut(0x2000, 0x3000),
        cut(0x5000, RDATA_ADDRESS),
        cut(0xc000, 0xd000),
    ];
    let mut twice = once.clone();
    remove_ranges(&mut twice, &again, &[]).unwrap();
    let all = [cut(0x2000, RDATA_ADDRESS), cut(0xb000, 0xd000)];
    assert_retained_bytes(&original, &twice, &all);
    assert_section_table(&original, &twice, &all);
    assert_relocations(&original, &twice, &all);
    assert_eq!(headers(&twice).sections.len(), 7 + 2);

    // A table without a free slot still takes what costs none.
    let mut full = toy_with_sections(29, PAGE);
    remove_ranges(&mut full, &[page_cut(5 * PAGE)], &[]).unwrap();
    let model = cut_model(&full);
    assert_eq!(model.capacity, CutCapacity::Cuts(0));
    let beside_the_hole = RemovableBytes {
        range: page_cut(6 * PAGE),
        contents: Contents::Data,
        can_be_cut: true,
        can_be_filled: true,
    };
    let alone = RemovableBytes {
        range: page_cut(11 * PAGE),
        ..beside_the_hole
    };
    assert_eq!(
        model.choose(&[beside_the_hole, alone]).cuts,
        [page_cut(6 * PAGE)]
    );
}

#[test]
fn executable_whose_table_is_full_is_cut_and_given_a_program_again() {
    let removable = |range: AddressRange| RemovableBytes {
        range,
        contents: Contents::Data,
        can_be_cut: true,
        can_be_filled: true,
    };
    let second_pages = |count: u32| (0..count).map(|index| page_cut((5 * index + 2) * PAGE));
    let with_program = |bytes: &[u8]| {
        let mut file = PEFile::init(bytes).unwrap();
        file.add_bun_section(b"payload", None).unwrap();
        file.data
    };

    // As a template is made: as many cuts as the table takes, and then the section of its own program.
    let sections = vec![toy_section(b".s", 5 * PAGE, 5 * PAGE, CODE); 11];
    let mut template = assemble_pe(IMAGE_FILE_MACHINE_AMD64, &sections, PAGE);
    let wanted: Vec<RemovableBytes> = second_pages(11).map(removable).collect();
    let plan = cut_model(&template).choose(&wanted);
    assert!(plan.uncut.is_some());
    remove_ranges(&mut template, &plan.cuts, &[]).unwrap();
    let template = with_program(&template);
    assert_eq!(headers(&template).sections.len(), MAX_SECTIONS_FOR_DETOURS);

    // As an executable is built on it: what touches a hole goes too, and its program takes the place of the template's.
    let holes = plan.cuts.iter();
    let beside: Vec<RemovableBytes> =
        (holes.map(|hole| page_cut(hole.end as u32)).map(removable)).collect();
    let again = cut_model(&template).choose(&beside);
    assert_eq!(again.cuts.len(), beside.len());
    let mut built = template.clone();
    remove_ranges(&mut built, &again.cuts, &[]).unwrap();
    let built = with_program(&built);
    assert!(check(&built, &headers(&built)).is_ok());
    assert!(headers(&built).sections.len() <= headers(&template).sections.len());
}

fn section_table(bytes: &[u8]) -> &[u8] {
    let size = headers(bytes).sections.len() * size_of::<SectionHeader>();
    &bytes[SECTION_TABLE_OFFSET..][..size]
}

fn hole_addresses(bytes: &[u8]) -> Vec<AddressRange> {
    let headers = headers(bytes);
    let holes = (headers.sections.iter()).filter_map(|section| find_hole(section, &headers));
    holes.collect()
}

fn assert_same_bytes_outside(first: &[u8], second: &[u8], ranges: &[AddressRange]) {
    for span in mapped_spans(first).unwrap() {
        for piece in subtract_cuts(span.addresses, ranges) {
            let expected = read_addresses(first, piece);
            assert!(read_addresses(second, piece) == expected, "{piece:#x?}");
        }
    }
}

#[test]
fn holes_go_back_to_the_sections_that_they_were_cut_out_of() {
    // `.text` ends inside a page, where no cut begins: a hole behind it is the beginning of `.rdata`.
    let sections = [
        toy_section(b".text", 8 * PAGE - 0x10, 8 * PAGE, CODE),
        toy_section(b".rdata", 8 * PAGE - 0x10, 8 * PAGE, READ_ONLY),
        toy_section(b".data", 2 * PAGE + 0x800, PAGE, WRITABLE),
        toy_section(b".bunblt", 8 * PAGE, 8 * PAGE, READ_ONLY),
    ];
    let original = assemble_pe(IMAGE_FILE_MACHINE_ARM64, &sections, TOY_SIZE_OF_HEADERS);
    let cuts = [
        cut(0x3000, 0x5000),
        cut(0x6000, 0x7000),
        cut(RDATA_ADDRESS, RDATA_ADDRESS + 2 * PAGE),
        cut(0xd000, 0xe000),
        cut(BUILTINS_ADDRESS + PAGE, BUILTINS_ADDRESS + 3 * PAGE),
    ];
    let mut filled = original.clone();
    remove_ranges(&mut filled, &cuts, &[]).unwrap();
    assert_eq!(hole_addresses(&filled), cuts);
    assert!(filled.len() < original.len());

    fill_holes(&mut filled, &[]).unwrap();
    assert!(check(&filled, &headers(&filled)).is_ok());
    assert!(section_table(&filled) == section_table(&original));
    assert_eq!(filled.len(), original.len());
    assert_eq!(cut_model(&filled), cut_model(&original));
    assert_same_bytes_outside(&original, &filled, &cuts);
    for cut in cuts {
        let bytes = read_addresses(&filled, cut).unwrap();
        assert!(bytes.iter().all(|byte| *byte == 0), "{cut:#x?}");
    }

    let mut file = PEFile::init(&filled).unwrap();
    file.recompute_pe_checksum().unwrap();
    assert!(file.data == filled);
}

#[test]
fn hole_stays_where_the_table_does_not_say_whose_it_is() {
    let original = toy();
    // The end of `.text`, which ends where a cut can begin. The beginning of a section that is found by its name. What is not
    // to be filled.
    let cuts = [
        cut(0x3000, 0x4000),
        cut(0x7000, RDATA_ADDRESS),
        cut(0xb000, 0xc000),
        cut(BUILTINS_ADDRESS, BUILTINS_ADDRESS + PAGE),
    ];
    let mut filled = remove_and_verify(&original, &cuts);
    fill_holes(&mut filled, &[cut(0xb800, 0xb810)]).unwrap();
    assert_eq!(hole_addresses(&filled), cuts[1..]);
    let never_cut_there = remove_and_verify(&original, &cuts[1..]);
    assert!(section_table(&filled) == section_table(&never_cut_there));
    assert_same_bytes_outside(&never_cut_there, &filled, &cuts[..1]);
    let given_back = read_addresses(&filled, cuts[0]).unwrap();
    assert!(given_back.iter().all(|byte| *byte == 0));

    let untouched = filled.clone();
    fill_holes(&mut filled, &[cut(0xb800, 0xb810)]).unwrap();
    assert!(filled == untouched);
    let mut without_holes = original.clone();
    fill_holes(&mut without_holes, &[]).unwrap();
    assert!(without_holes == original);
}

#[test]
fn executable_on_a_full_template_is_cut_where_the_whole_file_is_cut() {
    let removable = |range: AddressRange| RemovableBytes {
        range,
        contents: Contents::Data,
        can_be_cut: true,
        can_be_filled: true,
    };
    let with_program = |bytes: &[u8]| {
        let mut file = PEFile::init(bytes).unwrap();
        file.add_bun_section(b"payload", None).unwrap();
        file.data
    };
    let cut_as_chosen = |bytes: &mut Vec<u8>, wanted: &[RemovableBytes]| {
        let plan = cut_model(bytes).choose(wanted);
        assert!(plan.uncut.is_some());
        remove_ranges(bytes, &plan.cuts, &[]).unwrap();
        plan.cuts
    };
    let sections = [
        toy_section(b".text", 600 * PAGE - 0x10, 600 * PAGE, CODE),
        toy_section(b".rdata", 600 * PAGE - 0x10, 600 * PAGE, READ_ONLY),
    ];
    let whole = assemble_pe(IMAGE_FILE_MACHINE_AMD64, &sections, PAGE);
    // In every ten pages one or two that a template leaves out, and behind a page that stays three to six that a program leaves out.
    let places = (1..119u32).map(|index| (index, (10 * index + 1) * PAGE));
    let of_template: Vec<RemovableBytes> = places
        .clone()
        .map(|(index, start)| removable(cut(start, start + (1 + index % 2) * PAGE)))
        .collect();
    let of_program = places
        .map(|(index, start)| removable(cut(start + 3 * PAGE, start + (6 + index % 4) * PAGE)));
    let mut all: Vec<RemovableBytes> = of_template.iter().copied().chain(of_program).collect();
    all.sort_by_key(|item| item.range.start);

    let mut template = whole.clone();
    cut_as_chosen(&mut template, &of_template);
    let template = with_program(&template);
    assert_eq!(cut_model(&template).free_slots(), 0);

    let mut once = whole.clone();
    let cuts = cut_as_chosen(&mut once, &all);
    let once = with_program(&once);

    let mut beside_the_holes = template.clone();
    cut_as_chosen(
        &mut beside_the_holes,
        &all_that_is_in_the_file(&template, &all),
    );
    assert!(with_program(&beside_the_holes).len() > once.len() + 50 * PAGE as usize);

    let mut twice = template.clone();
    fill_holes(&mut twice, &[]).unwrap();
    assert_eq!(cut_as_chosen(&mut twice, &all), cuts);
    let twice = with_program(&twice);
    assert_eq!(twice.len(), once.len());
    assert!(section_table(&twice) == section_table(&once));
    let removed: Vec<AddressRange> = all.iter().map(|item| item.range).collect();
    assert_same_bytes_outside(&once, &twice, &removed);
}

fn all_that_is_in_the_file(bytes: &[u8], wanted: &[RemovableBytes]) -> Vec<RemovableBytes> {
    let holes = hole_addresses(bytes);
    let parts_of = |item: &RemovableBytes| {
        let item = *item;
        let parts = subtract_cuts(item.range, &holes).into_iter();
        parts.map(move |range| RemovableBytes { range, ..item })
    };
    wanted.iter().flat_map(parts_of).collect()
}

#[test]
fn header_room_limits_cuts() {
    let original = with_free_slots(toy_with_sections(10, PAGE), 4);
    assert_eq!(cut_model(&original).capacity, CutCapacity::Cuts(1));
    let cuts = [page_cut(5 * PAGE), page_cut(8 * PAGE), page_cut(11 * PAGE)];
    let mut trimmed = original.clone();
    remove_ranges(&mut trimmed, &cuts[..1], &[]).unwrap();
    assert_retained_bytes(&original, &trimmed, &cuts[..1]);
    assert_section_table(&original, &trimmed, &cuts[..1]);
    assert_image_error(&original, &cuts[..2], ImageError::HeaderRoomExhausted);

    let almost_full = toy_with_sections(28, PAGE);
    assert_eq!(cut_model(&almost_full).capacity, CutCapacity::Cuts(1));
    assert_image_error(&almost_full, &cuts[..2], ImageError::TooManyCuts);
}

#[test]
fn pointers_that_are_filled_lose_their_relocations() {
    const HIGHLOW: u16 = 0x3000;
    const DIR64: u16 = 0xa000;
    let encode = |blocks: &[(u32, &[u16])]| {
        let mut bytes = Vec::new();
        for (page, entries) in blocks {
            bytes.extend(page.to_le_bytes());
            bytes.extend((8 + 2 * entries.len() as u32).to_le_bytes());
            bytes.extend(entries.iter().flat_map(|entry| entry.to_le_bytes()));
        }
        bytes
    };
    let page = |index: u32| RDATA_ADDRESS + index * PAGE;
    let relocations = encode(&[
        (page(1), &[DIR64 | 0x08, DIR64 | 0x10]),
        (page(2), &[DIR64 | 0x08, DIR64 | 0x10, DIR64 | 0x18, 0]),
        (page(3), &[DIR64, DIR64 | 0xff8, DIR64 | 0xffc, 0]),
        (page(4), &[DIR64 | 0x08, DIR64 | 0x10]),
        (page(5), &[DIR64 | 0x08, HIGHLOW | 0x10]),
        (page(6), &[DIR64 | 0x08, DIR64 | 0x10, DIR64 | 0x18, 0]),
        (page(7), &[DIR64 | 0x08, 0]),
    ]);
    let kept = encode(&[
        (page(1), &[DIR64 | 0x10, 0]),
        (page(2), &[DIR64 | 0x08, DIR64 | 0x18]),
        (page(5), &[HIGHLOW | 0x10, 0]),
        (page(6), &[DIR64 | 0x08, DIR64 | 0x18]),
        (page(7), &[DIR64 | 0x08, 0]),
    ]);
    let fills = [
        cut(page(1), page(1) + 0x10),
        cut(page(2) + 0x10, page(2) + 0x18),
        cut(page(3), page(4)),
        cut(page(5), page(6)),
        // One pointer lies in two fills, and those around it in part in one.
        cut(page(6) + 0x0c, page(6) + 0x14),
        cut(page(6) + 0x14, page(6) + 0x1c),
    ]
    .map(|range| Fill {
        range,
        contents: Contents::Data,
    });
    let mut bytes = toy();
    write_at_address(&mut bytes, RELOC_ADDRESS, &relocations);
    edit_optional(&mut bytes, |optional| {
        optional.data_directories[IMAGE_DIRECTORY_ENTRY_BASERELOC].size = relocations.len() as u32;
    });

    remove_ranges(&mut bytes, &[page_cut(page(4))], &fills).unwrap();
    assert!(check(&bytes, &headers(&bytes)).is_ok());
    let blocks = read_addresses(&bytes, relocation_addresses(&bytes));
    assert_eq!(blocks, Some(&kept[..]));
    let behind = cut(
        RELOC_ADDRESS + kept.len() as u32,
        RELOC_ADDRESS + relocations.len() as u32,
    );
    let behind = read_addresses(&bytes, behind).unwrap();
    assert!(behind.iter().all(|byte| *byte == 0));
}

#[test]
fn malformed_relocation_block_fails() {
    let last_block = 10 * RELOCATION_BLOCK_SIZE;
    for (block, size) in [(0, 6u32), (0, 0x1000), (last_block, 8)] {
        let mut bytes = toy();
        write_at_address(&mut bytes, RELOC_ADDRESS + block + 4, &size.to_le_bytes());
        assert_no_cuts(&bytes, NoCutReason::HeadersUnreadable);
        let result = remove_ranges(&mut bytes, &[cut(0x3000, 0x5000)], &[]);
        assert!(
            matches!(result, Err(Error::Pe(pe::Error::InvalidPEFile))),
            "{size}"
        );
        assert!(!bytes.is_empty());
    }

    let mut unaligned_block = [0u8; 10];
    write_u32_at(&mut unaligned_block, 4, 10);
    let result = compact_relocation_blocks(&mut unaligned_block, &[], &[]);
    assert_eq!(result, Err(pe::Error::InvalidPEFile));
}

#[derive(Copy, Clone)]
struct ToyFunction {
    start: u32,
    record: u32,
}

fn encode_functions(architecture: Architecture, functions: &[ToyFunction]) -> Vec<u8> {
    let mut entries = Vec::new();
    for function in functions {
        entries.extend_from_slice(&function.start.to_le_bytes());
        if architecture == Architecture::X86_64 {
            entries.extend_from_slice(&(function.start + FUNCTION_SIZE).to_le_bytes());
        }
        entries.extend_from_slice(&function.record.to_le_bytes());
    }
    entries
}

/// All of `.text`, and a record for each in four pages of `.rdata`: those of two pages of code lie in one page.
fn toy_functions() -> Vec<ToyFunction> {
    let function_at = |index: u32| ToyFunction {
        start: TEXT_ADDRESS + index * FUNCTION_SIZE,
        record: RECORDS_ADDRESS + index * RECORD_SIZE,
    };
    (0..8 * PAGE / FUNCTION_SIZE).map(function_at).collect()
}

fn set_function_directory(bytes: &mut [u8], virtual_address: u32, size: u32) {
    edit_optional(bytes, |optional| {
        optional.data_directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION] = DataDirectory {
            virtual_address,
            size,
        };
    });
}

fn function_table_section(size: u32) -> SectionHeader {
    let raw_size = align_up_u32(size, FILE_ALIGNMENT).unwrap();
    toy_section(b".pdata", size, raw_size, READ_ONLY)
}

fn toy_with_functions(architecture: Architecture, functions: &[ToyFunction]) -> Vec<u8> {
    let entries = encode_functions(architecture, functions);
    let last_sections = [
        function_table_section(entries.len() as u32),
        toy_section(b".rodata", 2 * PAGE, 2 * PAGE, READ_ONLY),
    ];
    let mut bytes = toy_pe_with(architecture, &last_sections);
    write_at_address(&mut bytes, FUNCTION_TABLE_ADDRESS, &entries);
    set_function_directory(&mut bytes, FUNCTION_TABLE_ADDRESS, entries.len() as u32);
    bytes
}

fn function_directory(bytes: &[u8]) -> AddressRange {
    let directories = headers(bytes).optional.data_directories;
    directory_addresses(directories[IMAGE_DIRECTORY_ENTRY_EXCEPTION])
}

fn fill(range: AddressRange) -> Fill {
    let contents = if range.end <= u64::from(RDATA_ADDRESS) {
        Contents::Code
    } else {
        Contents::Data
    };
    Fill { range, contents }
}

fn functions_outside(functions: &[ToyFunction], ranges: &[Range<usize>]) -> Vec<ToyFunction> {
    let is_outside = |index: &usize| !ranges.iter().any(|range| range.contains(index));
    let indexes = (0..functions.len()).filter(is_outside);
    indexes.map(|index| functions[index]).collect()
}

/// The directory and the section both hold `expected` and end there, and all else in the file is what the cuts leave.
fn assert_function_table(
    original: &[u8],
    trimmed: &[u8],
    cuts: &[AddressRange],
    expected: &[ToyFunction],
) {
    let entries = encode_functions(architecture(original).unwrap(), expected);
    let size = entries.len() as u32;
    let table = widen_address_range(FUNCTION_TABLE_ADDRESS, size);
    assert_eq!(function_directory(trimmed), table);
    assert!(read_addresses(trimmed, table) == Some(&entries[..]));

    let sections = headers(trimmed).sections;
    let mut named = sections.iter().filter(|s| s.name.starts_with(b".pdata"));
    let section = named.next().unwrap();
    assert!(named.next().is_none());
    let raw_size = align_up_u32(size, FILE_ALIGNMENT).unwrap();
    assert_eq!(
        ({ section.virtual_size }, { section.size_of_raw_data }),
        (size, raw_size)
    );

    let end_of_pages = |range: AddressRange| crate::align_up(range.end, u64::from(PAGE));
    let old_table = function_directory(original);
    let given_up = AddressRange {
        start: end_of_pages(table),
        end: end_of_pages(old_table),
    };
    let mut holes = cuts.to_vec();
    holes.extend((!given_up.is_empty()).then_some(given_up));
    assert_section_table(original, trimmed, &holes);
    assert_relocations(original, trimmed, cuts);
    let mut changed = cuts.to_vec();
    changed.extend([
        old_table,
        page_cut(RELOC_ADDRESS),
        widen_address_range(DEBUG_POINTER_ADDRESS, 4),
    ]);
    assert_same_bytes_outside(original, trimmed, &merge_ranges(changed));
}

#[test]
fn entries_go_with_their_functions_and_with_their_records() {
    let functions = toy_functions();
    let function = |index: usize| widen_address_range(functions[index].start, FUNCTION_SIZE);
    let record = |index: usize| widen_address_range(functions[index].record, RECORD_SIZE);
    // Two pages of code, and the records of two others.
    let cuts = [cut(0x3000, 0x5000), page_cut(RECORDS_ADDRESS + 3 * PAGE)];
    let inside_a_function = widen_address_range(functions[30].start + 1, FUNCTION_SIZE - 1);
    let fills = [function(10), inside_a_function, record(20)].map(fill);
    let expected = functions_outside(&functions, &[10..11, 20..21, 512..1024, 1536..2048]);
    for architecture in ARCHITECTURES {
        let original = toy_with_functions(architecture, &functions);
        let mut trimmed = original.clone();
        remove_ranges(&mut trimmed, &cuts, &fills).unwrap();
        assert_function_table(&original, &trimmed, &cuts, &expected);

        let mut file = PEFile::init(&trimmed).unwrap();
        file.recompute_pe_checksum().unwrap();
        assert!(file.data == trimmed);
        file.add_bun_section(b"x", None).unwrap();
        assert!(check(&file.data, &headers(&file.data)).is_ok());
    }
}

#[test]
fn packed_record_is_no_address() {
    let mut functions = toy_functions();
    let records = page_cut(RECORDS_ADDRESS);
    for (function, flags) in functions.iter_mut().zip(1..=ARM64_PACKED_RECORD_FLAGS) {
        function.record |= flags;
    }
    functions[600].record = 0x1234_5601;
    let original = toy_with_functions(Architecture::Aarch64, &functions);
    let mut trimmed = original.clone();
    let packed_function = widen_address_range(functions[600].start, FUNCTION_SIZE);
    remove_ranges(&mut trimmed, &[records], &[fill(packed_function)]).unwrap();
    let expected = functions_outside(&functions, &[3..512, 600..601]);
    assert_function_table(&original, &trimmed, &[records], &expected);
}

#[test]
fn entries_go_where_nothing_is_cut() {
    let functions = toy_functions();
    // What the table loses is less than a page, and more.
    for count in [1, 700] {
        let fills = [fill(widen_address_range(0x2000, count * FUNCTION_SIZE))];
        let mut expected = functions.clone();
        expected.drain(256..256 + count as usize);
        for architecture in ARCHITECTURES {
            let original = toy_with_functions(architecture, &functions);
            let mut trimmed = original.clone();
            let mut editor = ImageEditor::open(&mut trimmed).unwrap();
            let saved = editor.remove_ranges(&[], &fills).unwrap();
            assert_eq!(saved as usize, original.len() - trimmed.len());
            assert_function_table(&original, &trimmed, &[], &expected);
        }
    }
}

#[test]
fn table_without_an_entry_leaves_a_hole() {
    for architecture in ARCHITECTURES {
        let original = toy_with_functions(architecture, &toy_functions()[256..300]);
        let mut trimmed = original.clone();
        remove_ranges(&mut trimmed, &[page_cut(0x2000)], &[]).unwrap();
        assert_eq!(function_directory(&trimmed), cut(0, 0));
        let holes = [page_cut(0x2000), page_cut(FUNCTION_TABLE_ADDRESS)];
        assert_section_table(&original, &trimmed, &holes);
    }
}

#[test]
fn removed_sections_can_only_be_read() {
    for architecture in ARCHITECTURES {
        let mut trimmed = toy_with_functions(architecture, &toy_functions()[256..300]);
        // In code, in data, and the table of functions. The second time a cut joins the hole beside it.
        for cuts in [
            [page_cut(0x2000), page_cut(0xb000)],
            [page_cut(0x3000), page_cut(0xe000)],
        ] {
            remove_ranges(&mut trimmed, &cuts, &[]).unwrap();
        }
        let sections = headers(&trimmed).sections;
        let removed: Vec<_> = (sections.iter())
            .filter(|section| section.name == REMOVED_SECTION_NAME)
            .map(|section| {
                let size_in_file = section.size_of_raw_data;
                let access = section.characteristics & IMAGE_SCN_MEM_MASK;
                (section.virtual_address, size_in_file, access)
            })
            .collect();
        let addresses = [0x2000, FUNCTION_TABLE_ADDRESS];
        assert_eq!(
            removed,
            addresses.map(|address| (address, 0, IMAGE_SCN_MEM_READ))
        );
        assert_eq!(hole_addresses(&trimmed).len(), 4);
        for section in sections
            .iter()
            .filter(|section| section.name == *b".rdata\0\0")
        {
            assert_eq!({ section.characteristics }, READ_ONLY);
        }
    }
}

#[test]
fn table_among_other_data_leaves_its_section_as_it_is() {
    let functions = &toy_functions()[200..300];
    let entries = encode_functions(Architecture::X86_64, functions);
    let address = RDATA_ADDRESS + PAGE;
    let original = edited_toy(|bytes| {
        write_at_address(bytes, address, &entries);
        set_function_directory(bytes, address, entries.len() as u32);
    });
    let mut trimmed = original.clone();
    remove_ranges(&mut trimmed, &[page_cut(0x2000)], &[]).unwrap();
    let retained = encode_functions(Architecture::X86_64, &functions[..56]);
    let table = widen_address_range(address, retained.len() as u32);
    assert_eq!(function_directory(&trimmed), table);
    let old_extent = read_addresses(&trimmed, function_directory(&original)).unwrap();
    assert!(old_extent[..retained.len()] == retained);
    assert!(old_extent[retained.len()..].iter().all(|byte| *byte == 0));
    assert_section_table(&original, &trimmed, &[page_cut(0x2000)]);
}

#[test]
fn table_of_a_template_ends_where_that_of_the_whole_file_ends() {
    let functions = toy_functions();
    let (of_template, of_program) = (cut(0x2000, 0x5000), cut(0x6000, 0x8000));
    for architecture in ARCHITECTURES {
        let mut once = toy_with_functions(architecture, &functions[..2000]);
        let mut twice = once.clone();
        remove_ranges(&mut once, &[of_template, of_program], &[]).unwrap();

        remove_ranges(&mut twice, &[of_template], &[]).unwrap();
        let behind_table = hole_addresses(&twice)[1];
        fill_holes(&mut twice, &[]).unwrap();
        assert_eq!(hole_addresses(&twice), [behind_table]);
        remove_ranges(&mut twice, &[of_template, of_program], &[]).unwrap();
        assert!(twice == once);
    }
}

#[test]
fn entries_go_that_an_earlier_cut_has_left() {
    let functions = toy_functions();
    let cuts = [page_cut(0x2000), page_cut(0x4000)];
    let original = toy_with_functions(Architecture::Aarch64, &functions);
    let table = function_directory(&original);
    let mut trimmed = original.clone();
    set_function_directory(&mut trimmed, 0, 0);
    remove_ranges(&mut trimmed, &cuts[..1], &[]).unwrap();
    set_function_directory(&mut trimmed, table.start as u32, table.len() as u32);
    remove_ranges(&mut trimmed, &cuts[1..], &[]).unwrap();
    let expected = functions_outside(&functions, &[256..512, 768..1024]);
    assert_function_table(&original, &trimmed, &cuts, &expected);
}

#[test]
fn slot_is_kept_for_the_pages_that_the_table_gives_up() {
    let functions = toy_functions();
    let free_slots = |bytes: &[u8]| cut_model(bytes).free_slots();
    let one_page = toy_with_functions(Architecture::Aarch64, &functions[..512]);
    let more_pages = toy_with_functions(Architecture::Aarch64, &functions);
    assert_eq!(free_slots(&more_pages), free_slots(&one_page) - 1);
    let mut in_front_of_hole = more_pages.clone();
    remove_ranges(&mut in_front_of_hole, &[], &[fill(cut(0x2000, 0x5000))]).unwrap();
    assert_eq!(free_slots(&in_front_of_hole), free_slots(&more_pages));

    // A table that lists the second page of each of `count` sections 40 times.
    let with_sections = |count: u32| {
        let page_of = |index: u32| (3 * (index / 40) + 2) * PAGE;
        let function_at = |index: u32| ToyFunction {
            start: page_of(index) + index % 40 * FUNCTION_SIZE,
            record: 1,
        };
        let functions: Vec<ToyFunction> = (0..40 * count).map(function_at).collect();
        let entries = encode_functions(Architecture::Aarch64, &functions);
        let mut sections = vec![toy_section(b".s", 3 * PAGE, 3 * PAGE, CODE); count as usize];
        sections.push(function_table_section(entries.len() as u32));
        let mut bytes = assemble_pe(IMAGE_FILE_MACHINE_ARM64, &sections, PAGE);
        let address = (3 * count + 1) * PAGE;
        write_at_address(&mut bytes, address, &entries);
        set_function_directory(&mut bytes, address, entries.len() as u32);
        bytes
    };
    let table_section = |bytes: &[u8]| {
        let sections = headers(bytes).sections;
        *(sections.iter().find(|s| s.name.starts_with(b".pdata"))).unwrap()
    };
    let removable = |index: u32| RemovableBytes {
        range: page_cut((3 * index + 2) * PAGE),
        contents: Contents::Code,
        can_be_cut: true,
        can_be_filled: true,
    };
    for count in [13, 14] {
        let mut trimmed = with_sections(count);
        let wanted: Vec<RemovableBytes> = (1..count).map(removable).collect();
        let plan = cut_model(&trimmed).choose(&wanted);
        assert!(plan.uncut.is_some());
        remove_ranges(&mut trimmed, &plan.cuts, &plan.fills).unwrap();
        assert_eq!({ table_section(&trimmed).virtual_size }, 40 * 8);
        let mut file = PEFile::init(&trimmed).unwrap();
        file.add_bun_section(b"payload", None).unwrap();
        assert!(check(&file.data, &headers(&file.data)).is_ok());
    }

    let filled = |original: &[u8], count: u32| {
        assert_no_cuts(original, NoCutReason::HeaderRoomExhausted);
        let fills: Vec<Fill> = ((1..count).map(|index| fill(removable(index).range))).collect();
        let mut trimmed = original.to_vec();
        let mut editor = ImageEditor::open(&mut trimmed).unwrap();
        editor.remove_ranges(&[], &fills).unwrap();
        trimmed
    };
    // Too few slots for a cut, and enough for the end of the table.
    for count in [28, 29] {
        let trimmed = filled(&with_sections(count), count);
        assert_eq!({ table_section(&trimmed).virtual_size }, 40 * 8);
    }
    // Without a slot the entries go all the same.
    for count in [30, 31, 92] {
        let full = with_sections(count);
        let trimmed = filled(&full, count);
        assert_eq!(function_directory(&trimmed).len(), 40 * 8);
        assert!(section_table(&trimmed) == section_table(&full));
    }
    // Without one for a program either, the file is not written anew.
    let overfull = with_sections(93);
    assert!(filled(&overfull, 93) == overfull);
}

#[test]
fn malformed_function_table_fails() {
    for architecture in ARCHITECTURES {
        let original = toy_with_functions(architecture, &toy_functions());
        let size = function_directory(&original).len() as u32;
        for (address, size) in [
            (FUNCTION_TABLE_ADDRESS, size - 4),
            (FUNCTION_TABLE_ADDRESS + 24, size),
            (DATA_ADDRESS + PAGE, 24),
        ] {
            let mut bytes = original.clone();
            set_function_directory(&mut bytes, address, size);
            assert_no_cuts(&bytes, NoCutReason::HeadersUnreadable);
            let untouched = bytes.clone();
            let mut editor = ImageEditor::open(&mut bytes).unwrap();
            let result = editor.remove_ranges(&[], &[fill(page_cut(0x2000))]);
            assert!(matches!(result, Ok(0)));
            assert!(bytes == untouched);
        }
    }
}

const UNWIND_PDATA_ADDRESS: u32 = 0x21000;
const UNWIND_BUN_ADDRESS: u32 = 0x23000;
const UNWIND_RECORD: u32 = RDATA_ADDRESS + 0x200;
const UNWIND_ROW_SIZE: u32 = 12;
const UNWIND_AMD64_RECORD: [u8; 8] = [0x01, 0x04, 0x02, 0x05, 0x04, 0x03, 0x01, 0x50];

fn unwind_words(words: &[u32]) -> Vec<u8> {
    words.iter().flat_map(|word| word.to_le_bytes()).collect()
}

fn toy_with_exception_directory(machine: u16, rows: u32) -> Vec<u8> {
    let row = |index: u32| {
        let address = TEXT_ADDRESS + 0x100 + index * 0x10;
        match machine {
            IMAGE_FILE_MACHINE_ARM64 => unwind_words(&[address, UNWIND_RECORD]),
            _ => unwind_words(&[address, address + 0x10, UNWIND_RECORD]),
        }
    };
    let table: Vec<u8> = (0..rows).flat_map(row).collect();
    let table_size = table.len() as u32;
    let table_raw_size = align_up_u32(table_size, FILE_ALIGNMENT).unwrap();
    let sections = [
        toy_section(b".text", 8 * PAGE, 8 * PAGE, CODE),
        toy_section(b".rdata", 8 * PAGE, 8 * PAGE, READ_ONLY),
        toy_section(b".data", 16 * PAGE, PAGE, WRITABLE),
        toy_section(b".pdata", table_size, table_raw_size, READ_ONLY),
        toy_section(b".rsrc", PAGE, PAGE, READ_ONLY),
    ];
    let mut bytes = assemble_pe(machine, &sections, TOY_SIZE_OF_HEADERS);
    write_at_address(&mut bytes, UNWIND_PDATA_ADDRESS, &table);
    let padding_start = mapped_spans(&bytes).unwrap()[3].file_offset as usize + table.len();
    bytes[padding_start..].fill(0);
    edit_optional(&mut bytes, |optional| {
        optional.data_directories[3] = DataDirectory {
            virtual_address: UNWIND_PDATA_ADDRESS,
            size: table_size,
        };
    });
    check(&bytes, &headers(&bytes)).unwrap();
    bytes
}

fn with_code(template: &[u8], payload: &[u8], code: Option<Range<u64>>) -> Vec<u8> {
    let mut file = PEFile::init(template).unwrap();
    file.add_bun_section(payload, code).unwrap();
    check(&file.data, &headers(&file.data)).unwrap();
    file.data
}

fn exception_directory(bytes: &[u8]) -> AddressRange {
    directory_addresses(headers(bytes).optional.data_directories[3])
}

#[test]
fn code_in_the_bun_section_has_a_row() {
    // With 41 rows there is room for one row and for no two.
    for rows in [1, 3, 41] {
        let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_AMD64, rows);
        let payload = [7u8; 5001];
        let written = with_code(&template, &payload, Some(1000..3000));
        let without_row = with_code(&template, &payload, None);

        let before = exception_directory(&template);
        let directory = exception_directory(&written);
        assert_eq!(directory.start, before.start);
        assert_eq!(directory.end, before.end + u64::from(UNWIND_ROW_SIZE));
        let table = read_addresses(&written, directory).unwrap();
        let (old_rows, new_row) = table.split_at(before.len() as usize);
        assert!(Some(old_rows) == read_addresses(&template, before));
        let record_address = UNWIND_BUN_ADDRESS + 5012;
        let code_address = UNWIND_BUN_ADDRESS + 8;
        let expected_row = [code_address + 1000, code_address + 3000, record_address];
        assert_eq!(new_row, unwind_words(&expected_row));
        let (rows, rest) = table.as_chunks::<{ UNWIND_ROW_SIZE as usize }>();
        assert!(rest.is_empty());
        let begins = rows.iter().map(|row| u32_at(row, 0));
        assert!(begins.is_sorted_by(|a, b| a < b));

        let record = read_addresses(&written, widen_address_range(record_address, 8)).unwrap();
        assert_eq!(record, [0x01, 0x04, 0x02, 0x05, 0x04, 0x03, 0x01, 0x50]);

        let [new, old, of_template] =
            [&written, &without_row, &template].map(|bytes| headers(bytes).sections);
        assert_eq!(new.len(), 6);
        for index in [0, 1, 2, 4] {
            assert!(bun_core::bytes_of(&new[index]) == bun_core::bytes_of(&old[index]));
        }
        assert_eq!(
            { new[3].virtual_size },
            of_template[3].virtual_size + UNWIND_ROW_SIZE
        );
        assert_eq!({ new[3].size_of_raw_data }, { old[3].size_of_raw_data });
        assert_eq!({ new[5].virtual_address }, UNWIND_BUN_ADDRESS);
        assert_eq!({ new[5].pointer_to_raw_data }, {
            old[5].pointer_to_raw_data
        });
        assert_eq!({ new[5].virtual_size }, 5012 + 8);
        assert_eq!({ old[5].virtual_size }, 5009);

        // But for the row, the record and the headers the file is the one without a row.
        let mut expected = without_row.clone();
        expected[..TOY_SIZE_OF_HEADERS as usize]
            .copy_from_slice(&written[..TOY_SIZE_OF_HEADERS as usize]);
        let row_start = new[3].pointer_to_raw_data as usize + before.len() as usize;
        expected[row_start..row_start + 12].copy_from_slice(new_row);
        let record_start = new[5].pointer_to_raw_data as usize + 5012;
        expected[record_start..record_start + 8].copy_from_slice(record);
        assert!(written == expected);
    }
}

fn toy_tables_without_room() -> Vec<Vec<u8>> {
    let toy = |rows| toy_with_exception_directory(IMAGE_FILE_MACHINE_AMD64, rows);
    let dirty_padding = {
        let mut bytes = toy(3);
        let row_start = mapped_spans(&bytes).unwrap()[3].file_offset as usize + 36;
        bytes[row_start + 5] = 1;
        bytes
    };
    let table_not_at_the_end = {
        let mut bytes = toy(3);
        edit_optional(&mut bytes, |optional| {
            optional.data_directories[3].size -= UNWIND_ROW_SIZE;
        });
        bytes
    };
    let no_virtual_size = {
        let mut bytes = toy(128);
        edit_section(&mut bytes, 3, |section| section.virtual_size = 0);
        bytes
    };
    vec![
        // 4 bytes are left in the last page.
        toy(341),
        dirty_padding,
        table_not_at_the_end,
        no_virtual_size,
    ]
}

#[test]
fn sections_behind_a_table_without_room_in_the_file_move_back() {
    let payload = [7u8; 4001];
    for rows in [42, 128, 298, 340] {
        let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_AMD64, rows);
        let written = with_code(&template, &payload, Some(1000..3000));
        let without_row = with_code(&template, &payload, None);
        let before = exception_directory(&template);
        let directory = exception_directory(&written);
        assert_eq!(directory.start, before.start);
        assert_eq!(directory.len(), before.len() + u64::from(UNWIND_ROW_SIZE));
        let table = read_addresses(&written, directory).unwrap();
        let (old_rows, new_row) = table.split_at(before.len() as usize);
        assert!(Some(old_rows) == read_addresses(&template, before));
        let code_address = UNWIND_BUN_ADDRESS + 8;
        let record_address = UNWIND_BUN_ADDRESS + 4012;
        let expected_row = [code_address + 1000, code_address + 3000, record_address];
        assert_eq!(new_row, unwind_words(&expected_row));

        let [new, old] = [&written, &without_row].map(|bytes| headers(bytes).sections);
        assert_eq!(new.len(), 6);
        let moved_by = new[3].size_of_raw_data - old[3].size_of_raw_data;
        assert!(moved_by == 0 || moved_by == FILE_ALIGNMENT);
        let room = (rows * 12).next_multiple_of(FILE_ALIGNMENT) - rows * 12;
        assert_eq!(moved_by == 0, room >= UNWIND_ROW_SIZE);
        for index in 0..6 {
            let [new, old] = [&new[index], &old[index]];
            assert_eq!({ new.virtual_address }, { old.virtual_address });
            let moved_by = if index > 3 { moved_by } else { 0 };
            let [start, old_start] = [new.pointer_to_raw_data, old.pointer_to_raw_data];
            assert_eq!(start, old_start + moved_by);
            let size = old.virtual_size.min(old.size_of_raw_data) as usize;
            let [start, old_start] = [start as usize, old_start as usize];
            assert!(written[start..start + size] == without_row[old_start..old_start + size]);
        }
        let template_again = with_code(&written, b"no code", None);
        assert!(exception_directory(&template_again) == before);
        assert!(with_code(&written, &payload, Some(1000..3000)) == written);
    }
}

#[test]
fn table_without_room_for_a_row_is_copied() {
    let payload = [7u8; 4001];
    for template in toy_tables_without_room() {
        let written = with_code(&template, &payload, Some(1000..3000));
        let without_row = with_code(&template, &payload, None);
        let before = exception_directory(&template);
        let directory = exception_directory(&written);
        let record_address = UNWIND_BUN_ADDRESS + 4012;
        assert_eq!(directory.start, u64::from(record_address) + 16);
        assert_eq!(directory.len(), before.len() + u64::from(UNWIND_ROW_SIZE));
        let copied = read_addresses(&written, directory).unwrap();
        let (old_rows, new_row) = copied.split_at(before.len() as usize);
        assert!(Some(old_rows) == read_addresses(&template, before));
        let code_address = UNWIND_BUN_ADDRESS + 8;
        let expected_row = [code_address + 1000, code_address + 3000, record_address];
        assert_eq!(new_row, unwind_words(&expected_row));
        let record = read_addresses(&written, widen_address_range(record_address, 8)).unwrap();
        assert_eq!(record, UNWIND_AMD64_RECORD);

        let [new, old] = [&written, &without_row].map(|bytes| headers(bytes).sections);
        for index in 0..5 {
            assert!(bun_core::bytes_of(&new[index]) == bun_core::bytes_of(&old[index]));
        }
        let end = u64::from({ new[5].virtual_address } + { new[5].virtual_size });
        assert_eq!(end, directory.end);

        let template_again = with_code(&written, b"no code", None);
        assert!(template_again == with_code(&template, b"no code", None));
        assert!(with_code(&written, &payload, Some(1000..3000)) == written);
    }
}

/// 4, 8 and 0 bytes are left in the last page.
const ROWS_THAT_FILL_A_PAGE: [u32; 3] = [341, 682, 1024];

fn toy_with_rows(rows: u32) -> Vec<u8> {
    let mut bytes = toy_with_functions(Architecture::X86_64, &toy_functions()[..rows as usize]);
    let end = mapped_file_range(&bytes, exception_directory(&bytes))
        .unwrap()
        .end;
    bytes[end..end.next_multiple_of(FILE_ALIGNMENT as usize)].fill(0);
    bytes
}

fn cut_to_rows(original: &[u8], rows: u32) -> Vec<u8> {
    let removed = cut(TEXT_ADDRESS + rows * FUNCTION_SIZE, RDATA_ADDRESS);
    let mut trimmed = original.to_vec();
    remove_ranges(&mut trimmed, &[], &[fill(removed)]).unwrap();
    trimmed
}

#[test]
fn row_takes_a_page_that_the_table_has_given_up() {
    let payload = [7u8; 4001];
    let original = toy_with_rows(2048);
    for rows in ROWS_THAT_FILL_A_PAGE {
        let template = cut_to_rows(&original, rows);
        let written = with_code(&template, &payload, Some(1000..3000));
        let before = exception_directory(&template);
        let directory = exception_directory(&written);
        assert_eq!(directory.start, before.start);
        assert_eq!(directory.len(), before.len() + u64::from(UNWIND_ROW_SIZE));
        let table = read_addresses(&written, directory).unwrap();
        let (old_rows, new_row) = table.split_at(before.len() as usize);
        assert!(Some(old_rows) == read_addresses(&template, before));
        let bun_address = headers(&template).optional.size_of_image;
        let code_address = bun_address + 8;
        let record_address = bun_address + 4012;
        let expected_row = [code_address + 1000, code_address + 3000, record_address];
        assert_eq!(new_row, unwind_words(&expected_row));

        let with_one_more_function = with_code(&cut_to_rows(&original, rows + 1), &payload, None);
        assert_eq!(written.len(), with_one_more_function.len());
        let [new, expected] = [&written, &with_one_more_function].map(|bytes| {
            let table = section_table(bytes);
            let count = headers(&template).sections.len();
            &table[..count * size_of::<SectionHeader>()]
        });
        assert!(new == expected);

        let template_again = with_code(&written, b"no code", None);
        assert!(template_again == with_code(&template, b"no code", None));
        assert!(with_code(&written, &payload, Some(1000..3000)) == written);
    }
}

fn raw_size_of(bytes: &[u8], name: &[u8]) -> u32 {
    let sections = headers(bytes).sections;
    let mut named = sections.iter().filter(|s| s.name.starts_with(name));
    named.next().unwrap().size_of_raw_data
}

#[test]
fn table_that_was_cut_is_without_its_row_as_it_was() {
    for rows in [42, 128] {
        let template = cut_to_rows(&toy_with_rows(2048), rows);
        let written = with_code(&template, &[7; 4001], Some(1000..3000));
        assert!(with_code(&written, b"no code", None) == with_code(&template, b"no code", None));

        let never_cut = toy_with_rows(rows);
        let written = with_code(&never_cut, &[7; 4001], Some(1000..3000));
        let without_row = with_code(&written, b"no code", None);
        let sizes = [&without_row, &never_cut].map(|bytes| raw_size_of(bytes, b".pdata"));
        assert_eq!(sizes[0], sizes[1] + FILE_ALIGNMENT);
    }
}

#[test]
fn only_the_section_of_rows_changes_its_size_behind_holes_that_touch() {
    let mut template = cut_to_rows(&toy_with_rows(2048), 128);
    remove_ranges(&mut template, &[page_cut(0x3000), page_cut(0x5000)], &[]).unwrap();
    let between_holes = create_removed_section(page_cut(0x4000)).unwrap().header;
    edit_section(&mut template, 2, |section| *section = between_holes);
    let written = with_code(&template, &[7; 4001], Some(1000..3000));
    let without_row = with_code(&written, b"no code", None);
    let sizes = |bytes: &[u8]| {
        [
            raw_size_of(bytes, b".pdata"),
            raw_size_of(bytes, b".rodata"),
        ]
    };
    assert_eq!(sizes(&template), [3 * FILE_ALIGNMENT, 2 * PAGE]);
    assert_eq!(sizes(&written), [4 * FILE_ALIGNMENT, 2 * PAGE]);
    assert_eq!(sizes(&without_row), sizes(&template));
}

#[test]
fn hole_keeps_its_last_page() {
    for rows in ROWS_THAT_FILL_A_PAGE {
        let template = cut_to_rows(&toy_with_rows(rows + 1), rows);
        let written = with_code(&template, &[7; 4001], Some(1000..3000));
        assert!(exception_directory(&written).start > exception_directory(&template).end);
        assert_eq!(hole_addresses(&written), hole_addresses(&template));
        assert_eq!(hole_addresses(&written).len(), 1);
    }
}

#[test]
fn row_takes_a_page_only_of_a_hole_that_touches_a_section_of_rows() {
    let mut functions = toy_functions();
    functions.truncate(1024);
    for function in &mut functions {
        function.record = UNWIND_RECORD;
    }
    let entries = encode_functions(Architecture::X86_64, &functions);
    let mut among_code = edited_toy(|bytes| {
        write_at_address(bytes, TEXT_ADDRESS + PAGE, &entries);
        set_function_directory(bytes, TEXT_ADDRESS + PAGE, entries.len() as u32);
    });
    let behind_table = cut(TEXT_ADDRESS + 4 * PAGE, TEXT_ADDRESS + 7 * PAGE);
    remove_ranges(&mut among_code, &[behind_table], &[]).unwrap();
    assert_eq!(exception_directory(&among_code).end, behind_table.start);
    assert!(is_hole(&headers(&among_code).sections[1]));

    let mut apart = cut_to_rows(&toy_with_rows(2048), 342);
    let size = 341 * UNWIND_ROW_SIZE;
    write_at_address(&mut apart, FUNCTION_TABLE_ADDRESS + size, &[0; 12]);
    set_function_directory(&mut apart, FUNCTION_TABLE_ADDRESS, size);
    let hole = headers(&apart).sections.iter().position(is_hole).unwrap();
    edit_section(&mut apart, hole - 1, |section| section.virtual_size = size);

    let mut dirty_padding = cut_to_rows(&toy_with_rows(2048), 341);
    let rows = mapped_file_range(&dirty_padding, exception_directory(&dirty_padding)).unwrap();
    dirty_padding[rows.end + 3] = 1;

    for template in [among_code, apart, dirty_padding, toy_with_rows(341)] {
        let written = write_program(&template, &[7; 4001], Some(1000..3000));
        let is_sound = |bytes: &[u8]| check(bytes, &headers(bytes)).is_ok();
        assert_eq!(is_sound(&written), is_sound(&template));
        assert!(section_table(&written).starts_with(section_table(&template)));
        let [before, after] = [&template, &written].map(|bytes| exception_directory(bytes));
        assert!(after.start > before.end);
        assert_eq!(after.len(), before.len() + u64::from(UNWIND_ROW_SIZE));
    }
}

#[test]
fn what_lies_behind_the_table_in_the_file_stays() {
    let cut_before = cut_to_rows(&toy_with_rows(2048), 128);
    let mut with_room = with_code(&cut_before, &[1; 100], Some(16..64));
    pe::remove_payload(&mut with_room).unwrap();
    let rows = mapped_file_range(&with_room, exception_directory(&with_room)).unwrap();
    for (offset, is_copied) in [(11, true), (12, false)] {
        let mut template = with_room.clone();
        template[rows.end + offset] = 1;
        for code in [None, Some(1000..3000)] {
            let written = with_code(&template, &[7; 4001], code.clone());
            let [before, after] = [&template, &written].map(|bytes| exception_directory(bytes));
            assert_eq!(after.start != before.start, is_copied && code.is_some());
            assert_eq!(raw_size_of(&written, b".pdata"), 4 * FILE_ALIGNMENT);
            assert!(with_code(&written, &[7; 4001], code) == written);
        }
    }
}

#[test]
fn page_goes_back_to_a_hole_without_a_size() {
    let template = cut_to_rows(&toy_with_rows(1000), 341);
    let mut written = with_code(&template, &[7; 4001], Some(1000..3000));
    let hole = headers(&written).sections.iter().position(is_hole).unwrap();
    assert_eq!({ headers(&written).sections[hole].virtual_size }, PAGE);
    edit_section(&mut written, hole, |section| section.virtual_size = 0);
    assert!(with_code(&written, b"no code", None) == with_code(&template, b"no code", None));
}

#[test]
fn page_goes_back_in_a_file_that_is_not_laid_anew() {
    let template = cut_to_rows(&toy_with_rows(2048), 341);
    let mut written = with_code(&template, &[7; 4001], Some(1000..3000));
    edit_pe_header(&mut written, |header| {
        header.pointer_to_symbol_table = 0x400
    });
    let without_row = write_program(&written, b"no code", None);
    assert!(check_section_addresses(&headers(&without_row)).is_ok());
    assert!(exception_directory(&without_row) == exception_directory(&template));
    assert_eq!(hole_addresses(&without_row), hole_addresses(&template));
    assert_eq!(raw_size_of(&without_row, b".pdata"), PAGE + FILE_ALIGNMENT);
    let with_row = write_program(&without_row, &[7; 4001], Some(1000..3000));
    assert!(section_table(&with_row) == section_table(&written));
    assert!(exception_directory(&with_row) == exception_directory(&written));
}

#[test]
fn template_is_cut_without_its_row() {
    let payload = [7u8; 4001];
    let as_template = |bytes: &[u8], is_copied: bool, takes_a_page: bool| {
        let mut template = with_code(bytes, &[1; 100], Some(16..64));
        let [before, after] = [bytes, &template].map(exception_directory);
        assert_eq!(after.start != before.start, is_copied);
        let [before, after] = [bytes, &template].map(hole_addresses);
        assert_eq!(after != before, takes_a_page);
        pe::remove_payload(&mut template).unwrap();
        assert!(exception_directory(&template) == exception_directory(bytes));
        assert_eq!(hole_addresses(&template), hole_addresses(bytes));
        template
    };
    for (original, is_copied) in [(toy_with_rows(2000), false), (toy_with_rows(2048), true)] {
        let cut_before = cut_to_rows(&original, 1024);
        for template in [
            as_template(&original, is_copied, false),
            as_template(&cut_before, false, true),
        ] {
            for rows in [100].into_iter().chain(ROWS_THAT_FILL_A_PAGE) {
                let trimmed = [&template, &original].map(|bytes| cut_to_rows(bytes, rows));
                for code in [None, Some(1000..3000)] {
                    let [on_template, on_original] = (trimmed.each_ref())
                        .map(|trimmed| with_code(trimmed, &payload, code.clone()));
                    assert!(on_template == on_original);
                }
            }
        }
    }

    // The hole is what was cut out of the next section.
    let mut next_is_cut = toy_with_rows(1024);
    let next = FUNCTION_TABLE_ADDRESS + 3 * PAGE;
    remove_ranges(&mut next_is_cut, &[cut(next, next + 2 * PAGE)], &[]).unwrap();
    as_template(&next_is_cut, false, true);

    let mut without_payload = toy_with_rows(3);
    pe::remove_payload(&mut without_payload).unwrap();
    assert!(without_payload == toy_with_rows(3));
}

#[test]
fn section_keeps_a_page_that_no_hole_takes() {
    for rows in ROWS_THAT_FILL_A_PAGE {
        let template = with_code(&toy_with_rows(rows + 9), &[1; 100], Some(16..64));
        let cut_with_its_row = cut_to_rows(&template, rows);
        assert!(hole_addresses(&cut_with_its_row).is_empty());
        for (code, new_rows) in [(None, rows), (Some(1000..3000), rows + 1)] {
            let written = with_code(&cut_with_its_row, &[7; 4001], code);
            let size = exception_directory(&written).len();
            assert_eq!(size, u64::from(new_rows * UNWIND_ROW_SIZE));
        }
    }
}

#[test]
fn image_without_a_table_is_written_as_without_code() {
    let payload = [7u8; 4001];
    for machine in [IMAGE_FILE_MACHINE_AMD64, IMAGE_FILE_MACHINE_ARM64] {
        let mut template = toy_with_exception_directory(machine, 3);
        edit_optional(&mut template, |optional| {
            optional.data_directories[3].size = 0
        });
        let written = with_code(&template, &payload, Some(1000..3000));
        let size = TOY_SIZE_OF_HEADERS as usize;
        assert!(written[size..] == with_code(&template, &payload, None)[size..]);
        assert!(exception_directory(&written) == exception_directory(&template));
        assert_eq!({ headers(&written).sections[5].virtual_size }, 4009);
        assert!(crate::pe_unwind::PayloadRows::find(&written).is_none());
    }
}

#[test]
fn row_follows_a_payload_that_grown_resources_move() {
    let mut templates = toy_tables_without_room();
    for rows in [3, 42] {
        templates.push(toy_with_exception_directory(IMAGE_FILE_MACHINE_AMD64, rows));
    }
    for template in templates {
        let written = with_code(&template, &[7; 4001], Some(1000..3000));
        let row = crate::pe_unwind::PayloadRows::find(&written).unwrap();
        let mut file = PEFile::init(&written).unwrap();
        assert!(matches!(file.write_payload_rows(&row), Ok(false)));
        assert!(file.data == written);

        let mut moved = written.clone();
        edit_section(&mut moved, 4, |section| section.virtual_size = 3 * PAGE);
        edit_section(&mut moved, 5, |section| section.virtual_address += 2 * PAGE);
        edit_optional(&mut moved, |optional| optional.size_of_image += 2 * PAGE);
        let mut file = PEFile::init(&moved).unwrap();
        assert!(matches!(file.write_payload_rows(&row), Ok(true)));
        assert!(matches!(file.write_payload_rows(&row), Ok(false)));
        let moved = file.data;
        assert!(check(&moved, &headers(&moved)).is_ok());

        let directory = exception_directory(&moved);
        let last = AddressRange {
            start: directory.end - u64::from(UNWIND_ROW_SIZE),
            end: directory.end,
        };
        let bun_address = UNWIND_BUN_ADDRESS + 2 * PAGE;
        let code_address = bun_address + 8;
        let record_address = bun_address + 4012;
        let expected = [code_address + 1000, code_address + 3000, record_address];
        assert_eq!(
            read_addresses(&moved, last).unwrap(),
            unwind_words(&expected)
        );
        let record = read_addresses(&moved, widen_address_range(record_address, 8)).unwrap();
        assert_eq!(record, UNWIND_AMD64_RECORD);

        let without_row = with_code(&moved, b"no code", None);
        assert!(exception_directory(&without_row) == exception_directory(&template));
    }
}

#[test]
fn range_that_is_no_code_gives_no_row() {
    let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_AMD64, 3);
    let without_row = exception_directory(&template);
    for code in [0..0, 50..50, 0..101, 101..102] {
        let written = with_code(&template, &[7; 100], Some(code));
        assert!(exception_directory(&written) == without_row);
    }
    let written = with_code(&template, &[7; 100], Some(0..100));
    assert!(exception_directory(&written) != without_row);
}

#[test]
fn template_with_a_row_gives_it_up() {
    let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_AMD64, 41);
    let without_code = |template: &[u8]| {
        let mut file = PEFile::init(template).unwrap();
        file.add_bun_section(b"no code", None).unwrap();
        file.data
    };
    let large_payload = vec![7; 100_000];
    let small = with_code(&template, &[7; 100], Some(16..64));
    let large = with_code(&template, &large_payload, Some(4096..90_000));
    assert!(with_code(&small, &large_payload, Some(4096..90_000)) == large);
    assert!(with_code(&large, &[7; 100], Some(16..64)) == small);
    let expected = without_code(&template);
    assert!(without_code(&small) == expected);
    assert!(without_code(&large) == expected);
    assert!(without_code(&expected) == expected);
}

#[test]
fn code_in_a_section_of_its_own_has_a_row() {
    let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_AMD64, 3);
    let payload = create_program(7);
    let written = with_code(&template, &payload, Some(pages_of_payload(2, 5)));
    let directory = exception_directory(&written);
    let row = AddressRange {
        start: directory.end - u64::from(UNWIND_ROW_SIZE),
        end: directory.end,
    };
    let record_address = UNWIND_BUN_ADDRESS + (payload.len() as u32 + 8).next_multiple_of(4);
    let expected = [
        UNWIND_BUN_ADDRESS + 2 * PAGE,
        UNWIND_BUN_ADDRESS + 5 * PAGE,
        record_address,
    ];
    assert_eq!(
        read_addresses(&written, row).unwrap(),
        unwind_words(&expected)
    );
    let record = read_addresses(&written, widen_address_range(record_address, 8)).unwrap();
    assert_eq!(record, UNWIND_AMD64_RECORD);
}

#[test]
fn template_with_a_row_is_cut_again_as_the_whole_file_is_cut() {
    let functions = toy_functions();
    let payload = create_program(3);
    let cut_to = |bytes: &[u8], count: usize| {
        let mut bytes = bytes.to_vec();
        pe::remove_payload(&mut bytes).unwrap();
        fill_holes(&mut bytes, &[]).unwrap();
        let fills = [fill(cut(functions[count].start, RDATA_ADDRESS))];
        remove_ranges(&mut bytes, &[], &fills).unwrap();
        with_code(&bytes, &payload, Some(pages_of_payload(1, 2)))
    };
    let whole = toy_with_functions(Architecture::X86_64, &functions);
    // With 1365 rows the row has a page of the hole. With 1706 the hole has none to give, and the table is copied.
    for of_template in [1500, 1365, 1706] {
        let template = cut_to(&whole, of_template);
        let is_copied = exception_directory(&template).start != exception_directory(&whole).start;
        assert_eq!(is_copied, of_template == 1706);
        // A row begins a page behind 341, 682 and 1024 others.
        for count in [340, 341, 342, 682, 700, 1023, 1024, 1025] {
            assert!(cut_to(&template, count) == cut_to(&whole, count), "{count}");
        }
    }
    let whole = toy_with_functions(Architecture::Aarch64, &functions);
    for of_template in [1500, 1024, 1536] {
        let template = cut_to(&whole, of_template);
        let is_copied = exception_directory(&template).start != exception_directory(&whole).start;
        assert_eq!(is_copied, of_template == 1536);
        for count in [511, 512, 513, 700, 1023, 1024, of_template.min(1025)] {
            assert!(cut_to(&template, count) == cut_to(&whole, count), "{count}");
        }
    }
}

const ARM64_FULL_ROW: u32 = 0xf_fffc;
const ARM64_FULL_RECORD: [u8; 8] = [0xff, 0xff, 0x03, 0x08, 0xe5, 0xe1, 0x81, 0xe4];

/// Two pages of data, the code, and 100 bytes of data.
fn with_arm64_code(template: &[u8], code_size: u32) -> Vec<u8> {
    let start = u64::from(2 * PAGE - 8);
    let end = start + u64::from(code_size);
    with_code(template, &vec![7; end as usize + 100], Some(start..end))
}

/// The table holds the rows of the template, and behind them those of the code, each with the record that it names.
fn assert_arm64_rows(written: &[u8], template: &[u8], code: u32, expected: &[(u32, u32)]) {
    let table = read_addresses(written, exception_directory(written)).unwrap();
    let before = read_addresses(template, exception_directory(template)).unwrap();
    let (old_rows, new_rows) = table.split_at(before.len());
    assert!(old_rows == before);
    let (new_rows, rest) = new_rows.as_chunks::<8>();
    assert!(rest.is_empty());
    let describe = |row: &[u8; 8]| {
        let record = u32_at(row, 4);
        assert!(record.is_multiple_of(4));
        let record = read_addresses(written, widen_address_range(record, 8)).unwrap();
        assert_eq!(record[4..], ARM64_FULL_RECORD[4..]);
        (u32_at(row, 0) - code, u32_at(record, 0))
    };
    let found: Vec<(u32, u32)> = new_rows.iter().map(describe).collect();
    assert_eq!(found, expected);
}

const ARM64_CODE_OF_THREE_ROWS: u32 = 2 * ARM64_FULL_ROW + 0x40;
const ARM64_THREE_ROWS: [(u32, u32); 3] = [
    (0, 0x0803_ffff),
    (ARM64_FULL_ROW, 0x0803_ffff),
    (2 * ARM64_FULL_ROW, 0x0800_0010),
];

#[test]
fn arm64_code_has_a_row_for_each_megabyte() {
    let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_ARM64, 3);
    let cases: [(u32, &[(u32, u32)]); 6] = [
        (4, &[(0, 0x0800_0001)]),
        (6, &[(0, 0x0800_0002)]),
        (ARM64_FULL_ROW - 4, &[(0, 0x0803_fffe)]),
        (ARM64_FULL_ROW, &[(0, 0x0803_ffff)]),
        (
            ARM64_FULL_ROW + 4,
            &[(0, 0x0803_ffff), (ARM64_FULL_ROW, 0x0800_0001)],
        ),
        (ARM64_CODE_OF_THREE_ROWS, &ARM64_THREE_ROWS),
    ];
    for (code_size, expected) in cases {
        let written = with_arm64_code(&template, code_size);
        assert_arm64_rows(&written, &template, UNWIND_BUN_ADDRESS + 2 * PAGE, expected);
        let directory = exception_directory(&written);
        assert_eq!(directory.start, u64::from(UNWIND_PDATA_ADDRESS));
        let section = headers(&written).sections[3];
        assert_eq!(u64::from(section.virtual_size), directory.len());
    }
}

#[test]
fn arm64_rows_but_the_last_share_a_record() {
    let unwinding = CodeUnwinding {
        architecture: Architecture::Aarch64,
        code_size: ARM64_CODE_OF_THREE_ROWS,
    };
    let last_record = [0x10, 0x00, 0x00, 0x08, 0xe5, 0xe1, 0x81, 0xe4];
    assert_eq!(
        unwinding.records(),
        [ARM64_FULL_RECORD, last_record].concat()
    );
    let expected = [0x1000, 0x40, 0x10_0ffc, 0x40, 0x20_0ff8, 0x48];
    assert_eq!(unwinding.rows(0x1000, 0x40), unwind_words(&expected));
    assert_eq!((unwinding.row_count(), unwinding.size_of_rows()), (3, 24));

    for (code_size, row_count) in [(0, 1), (u32::MAX, 4097)] {
        let unwinding = CodeUnwinding {
            code_size,
            ..unwinding
        };
        assert_eq!(unwinding.row_count(), row_count);
        assert_eq!(unwinding.rows(0, 0).len(), unwinding.size_of_rows());
        assert_eq!(unwinding.records().len(), 16);
    }
}

/// How many rows the template has, how far what lies behind its table moves in the file for three more, and whether it is copied.
const ARM64_TABLES: [(u32, u32, bool); 6] = [
    (61, 0, false),
    (62, FILE_ALIGNMENT, false),
    (64, FILE_ALIGNMENT, false),
    (509, 0, false),
    (510, 0, true),
    (512, 0, true),
];

#[test]
fn arm64_rows_lie_where_all_of_them_have_room() {
    for (rows, moved_by, is_copied) in ARM64_TABLES {
        let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_ARM64, rows);
        let written = with_arm64_code(&template, ARM64_CODE_OF_THREE_ROWS);
        let code = UNWIND_BUN_ADDRESS + 2 * PAGE;
        assert_arm64_rows(&written, &template, code, &ARM64_THREE_ROWS);
        let directory = exception_directory(&written);
        assert_eq!(
            directory.start >= u64::from(UNWIND_BUN_ADDRESS),
            is_copied,
            "{rows}"
        );
        let [new, old] = [&written, &template].map(|bytes| headers(bytes).sections);
        assert_eq!(
            { new[4].pointer_to_raw_data },
            old[4].pointer_to_raw_data + moved_by,
            "{rows}"
        );

        let without_code = with_code(&written, b"no code", None);
        assert!(exception_directory(&without_code) == exception_directory(&template));
        assert_arm64_rows(&without_code, &template, code, &[]);
        let fewer_rows = with_arm64_code(&written, 8);
        assert_arm64_rows(&fewer_rows, &template, code, &[(0, 0x0800_0002)]);
        assert!(with_arm64_code(&written, ARM64_CODE_OF_THREE_ROWS) == written);
    }
}

#[test]
fn arm64_rows_get_more_room_than_one_file_alignment() {
    let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_ARM64, 60);
    for (row_count, raw_size, is_copied) in [
        (4, 512, false),
        (5, 1024, false),
        (69, 1536, false),
        (452, 4096, false),
        (453, 512, true),
    ] {
        let code_size = row_count * ARM64_FULL_ROW;
        let mut file = PEFile::init(&template).unwrap();
        fit_section_of_rows(&mut file, Some(code_size), 3).unwrap();
        let section = headers(&file.data).sections[3];
        assert_eq!({ section.size_of_raw_data }, raw_size);
        let rows = NewRows::plan(&file.data, code_size).unwrap().unwrap();
        let copy = usize::from(is_copied) * (8 + (60 + row_count as usize) * 8);
        assert_eq!(rows.size(), 16 + copy);
    }
}

#[test]
fn arm64_rows_take_a_page_that_the_table_has_given_up() {
    let whole = toy_with_functions(Architecture::Aarch64, &toy_functions());
    let code = headers(&whole).optional.size_of_image + 2 * PAGE;
    // All rows fill four pages, and the hole keeps the last.
    for (rows, is_copied) in [
        (509, false),
        (510, false),
        (512, false),
        (1023, false),
        (1533, false),
        (1534, true),
        (1536, true),
    ] {
        let template = cut_to_rows(&whole, rows);
        let written = with_arm64_code(&template, ARM64_CODE_OF_THREE_ROWS);
        assert_arm64_rows(&written, &template, code, &ARM64_THREE_ROWS);
        let [before, after] = [&template, &written].map(|bytes| exception_directory(bytes));
        assert_eq!(after.start != before.start, is_copied, "{rows}");
        let cut_as_far = cut_to_rows(&whole, rows + 3 * u32::from(!is_copied));
        assert_eq!(hole_addresses(&written), hole_addresses(&cut_as_far));
        let sizes = [&written, &cut_as_far].map(|bytes| raw_size_of(bytes, b".pdata"));
        assert_eq!(sizes[0], sizes[1], "{rows}");

        assert!(with_code(&written, b"no code", None) == with_code(&template, b"no code", None));
        assert!(with_arm64_code(&written, 8) == with_arm64_code(&template, 8));
        assert!(with_arm64_code(&written, ARM64_CODE_OF_THREE_ROWS) == written);
    }
}

#[test]
fn arm64_rows_take_as_many_pages_as_the_hole_gives() {
    let whole = toy_with_functions(Architecture::Aarch64, &toy_functions());
    let payload = headers(&whole).optional.size_of_image;
    let mut file = PEFile::init(&cut_to_rows(&whole, 510)).unwrap();
    for (row_count, raw_size, is_copied) in [
        (1026, 3 * PAGE, false),
        (1027, PAGE, true),
        (515, 2 * PAGE + FILE_ALIGNMENT, false),
        (3, PAGE + FILE_ALIGNMENT, false),
        (2, PAGE, false),
    ] {
        let code_size = row_count * ARM64_FULL_ROW;
        fit_section_of_rows(&mut file, Some(code_size), 3).unwrap();
        assert_eq!(raw_size_of(&file.data, b".pdata"), raw_size, "{row_count}");
        let rows = NewRows::plan(&file.data, code_size).unwrap().unwrap();
        assert_eq!(rows.size() > 16, is_copied, "{row_count}");
        if is_copied {
            continue;
        }
        let end_of_file = file.data.len();
        let mut written = file.data.clone();
        written.resize(end_of_file + rows.size(), 0);
        rows.write(&mut written, payload, payload, end_of_file)
            .unwrap();
        let cut_as_far = cut_to_rows(&whole, 510 + row_count);
        assert!(section_table(&written) == section_table(&cut_as_far));
        assert!(exception_directory(&written) == exception_directory(&cut_as_far));
        remove_rows(&mut written, payload).unwrap();
        assert!(written[..end_of_file] == file.data[..]);
    }
}

#[test]
fn arm64_rows_follow_a_payload_that_resources_move() {
    for (rows, ..) in ARM64_TABLES {
        let template = toy_with_exception_directory(IMAGE_FILE_MACHINE_ARM64, rows);
        let written = with_arm64_code(&template, ARM64_CODE_OF_THREE_ROWS);
        let found = crate::pe_unwind::PayloadRows::find(&written).unwrap();
        let mut file = PEFile::init(&written).unwrap();
        assert!(matches!(file.write_payload_rows(&found), Ok(false)));
        assert!(file.data == written);

        // So far that the first row names an address in front of the payload, and so far that all do.
        for moved_by in [4 * PAGE, 0x400 * PAGE] {
            let mut moved = written.clone();
            edit_section(&mut moved, 4, |section| section.virtual_size += moved_by);
            for index in 5..8 {
                edit_section(&mut moved, index, |section| {
                    section.virtual_address += moved_by
                });
            }
            edit_optional(&mut moved, |optional| optional.size_of_image += moved_by);
            let mut file = PEFile::init(&moved).unwrap();
            assert!(matches!(file.write_payload_rows(&found), Ok(true)));
            assert!(matches!(file.write_payload_rows(&found), Ok(false)));
            let moved = file.data;
            assert!(check(&moved, &headers(&moved)).is_ok());
            let code = UNWIND_BUN_ADDRESS + moved_by + 2 * PAGE;
            assert_arm64_rows(&moved, &template, code, &ARM64_THREE_ROWS);

            let without_code = with_code(&moved, b"no code", None);
            assert!(exception_directory(&without_code) == exception_directory(&template));
        }
    }
}
