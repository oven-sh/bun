use bun_core::slice_to_nul;

use super::*;
use crate::cut_model::{Contents, RemovableBytes};
use crate::image::{ImageEditor, KnownSection, SectionLocation};
use crate::macho::{MachoError, MachoFile};
use crate::macho_types::{dyld_chained_fixups_header, load_command};

mod toy;

pub(crate) use toy::toy_macho;
use toy::{
    BSS_SECTION_INDEX, CSTRING_SECTION_INDEX, DATA_INDEX, HEADER_PAD, IMAGE_BASE, IMPORT_NAMES,
    LINKED_TOY, PAGE, PAGEZERO_INDEX, TEXT_INDEX, TEXT_SECTION_INDEX, TOY_IMPORTS,
    TOY_SECTION_COUNT, TRIM_TABLE_SECTION_INDEX, ToyOptions, create_toy, cut,
};

const UUID_COMMAND_SIZE: usize = 24;
const UNKNOWN_COMMAND: u32 = 0x7f;
const PAYLOAD: [u8; 0x5000] = [7; 0x5000];

fn toy() -> Vec<u8> {
    create_toy(LINKED_TOY)
}

fn command_offset(bytes: &[u8], cmd: u32) -> usize {
    let commands = parse(bytes).unwrap().commands;
    let mut starts = commands.iter().map(|(_, range)| range.start);
    let has_cmd = |start: &usize| read_struct::<u32>(&bytes[*start..]) == cmd;
    starts.find(has_cmd).unwrap()
}

fn segment_command_offset(bytes: &[u8], segment_index: usize) -> usize {
    let commands = parse(bytes).unwrap().commands;
    let mut segments = commands
        .iter()
        .filter(|(kind, _)| matches!(kind, CommandKind::Segment));
    segments.nth(segment_index).unwrap().1.start
}

fn edit_struct<T: bun_core::Pod>(bytes: &mut [u8], offset: usize, edit: impl FnOnce(&mut T)) {
    let mut value: T = read_struct(&bytes[offset..]);
    edit(&mut value);
    write_struct(&mut bytes[offset..], &value);
}

fn edit_command<T: bun_core::Pod>(bytes: &mut [u8], cmd: u32, edit: impl FnOnce(&mut T)) {
    let offset = command_offset(bytes, cmd);
    edit_struct(bytes, offset, edit);
}

fn retype_uuid_command(bytes: &mut [u8], cmd: u32) {
    edit_command(bytes, LC::UUID, |uuid: &mut load_command| uuid.cmd = cmd);
}

fn edit_segment(
    bytes: &mut [u8],
    segment_index: usize,
    edit: impl FnOnce(&mut segment_command_64),
) {
    let offset = segment_command_offset(bytes, segment_index);
    edit_struct(bytes, offset, edit);
}

fn edit_section(
    bytes: &mut [u8],
    segment_index: usize,
    section_index: usize,
    edit: impl FnOnce(&mut section_64),
) {
    let sections_offset = segment_command_offset(bytes, segment_index) + SEGMENT_COMMAND_SIZE;
    edit_struct(bytes, sections_offset + section_index * SECTION_SIZE, edit);
}

fn edit_fixups_header(bytes: &mut [u8], edit: impl FnOnce(&mut dyld_chained_fixups_header)) {
    let command: linkedit_data_command = read_command_of(bytes, LC::DYLD_CHAINED_FIXUPS).unwrap();
    edit_struct(bytes, command.dataoff as usize, edit);
}

fn read_command_of<T: AnyBitPattern>(bytes: &[u8], cmd: u32) -> Option<T> {
    find_command(bytes, &parse(bytes).unwrap(), cmd).unwrap()
}

fn find_blob(bytes: &[u8], cmd: u32) -> Option<&[u8]> {
    let command: linkedit_data_command = read_command_of(bytes, cmd)?;
    Some(&bytes[command.dataoff as usize..][..command.datasize as usize])
}

fn read_symbols(bytes: &[u8]) -> Vec<nlist_64> {
    let table: symtab_command = read_command_of(bytes, LC::SYMTAB).unwrap();
    let symbols = &bytes[table.symoff as usize..][..SYMBOL_SIZE * table.nsyms as usize];
    symbols.chunks_exact(SYMBOL_SIZE).map(read_struct).collect()
}

fn read_sections(bytes: &[u8]) -> Vec<section_64> {
    let segments = parse(bytes).unwrap().segments;
    segments
        .into_iter()
        .flat_map(|segment| segment.sections)
        .collect()
}

fn read_segment_names(bytes: &[u8]) -> Vec<Vec<u8>> {
    let segments = parse(bytes).unwrap().segments;
    segments
        .iter()
        .map(|segment| segment.command.seg_name().to_vec())
        .collect()
}

fn read_addresses(bytes: &[u8], range: AddressRange) -> Option<&[u8]> {
    let spans = mapped_spans(bytes).unwrap();
    let span = spans.iter().find(|span| span.addresses.contains(range))?;
    let offset = (span.file_offset + (range.start - span.addresses.start)) as usize;
    bytes.get(offset..offset + range.len() as usize)
}

fn find_section(bytes: &[u8], section: KnownSection) -> SectionLocation {
    let mut bytes = bytes.to_vec();
    let image = ImageEditor::open(&mut bytes).unwrap();
    image.find_section(section).unwrap()
}

fn unchanged_contents(bytes: &[u8]) -> Vec<&[u8]> {
    let symbol_table: symtab_command = read_command_of(bytes, LC::SYMTAB).unwrap();
    let dynamic_symbol_table: dysymtab_command = read_command_of(bytes, LC::DYSYMTAB).unwrap();
    let indirect_symbols_size = size_of::<u32>() * dynamic_symbol_table.nindirectsyms as usize;
    let mut contents = vec![
        find_blob(bytes, LC::DYLD_EXPORTS_TRIE).unwrap(),
        find_blob(bytes, LC::FUNCTION_STARTS).unwrap(),
        &bytes[symbol_table.stroff as usize..][..symbol_table.strsize as usize],
        &bytes[dynamic_symbol_table.indirectsymoff as usize..][..indirect_symbols_size],
        &bytes[command_offset(bytes, LC::UUID)..][..UUID_COMMAND_SIZE],
    ];
    if let Some(fixups) = find_blob(bytes, LC::DYLD_CHAINED_FIXUPS) {
        let header: dyld_chained_fixups_header = read_struct(fixups);
        let imports_size = size_of::<u32>() * TOY_IMPORTS.len() + IMPORT_NAMES.len();
        contents.push(&fixups[header.imports_offset as usize..][..imports_size]);
    }
    contents
}

fn assert_retained_bytes(original: &[u8], trimmed: &[u8], cuts: &[AddressRange]) {
    let header_room_end = IMAGE_BASE + parse(original).unwrap().header_room_end as u64;
    for span in mapped_spans(original).unwrap() {
        for mut part in subtract_cuts(span.addresses, cuts) {
            part.start = part.start.max(header_room_end);
            let expected = read_addresses(original, part);
            assert!(expected.is_some());
            assert!(read_addresses(trimmed, part) == expected, "{part:#x?}");
        }
    }
    for address in cuts.iter().flat_map(|cut| [cut.start, cut.end - 1]) {
        let byte = AddressRange::from_size(address, 1).unwrap();
        assert!(read_addresses(trimmed, byte).is_none());
    }
}

fn assert_segments(original: &[u8], trimmed: &[u8]) {
    let (old, new) = (parse(original).unwrap(), parse(trimmed).unwrap());
    let mut piece_counts = vec![0; old.segments.len()];
    for segment in &new.segments {
        let command = &segment.command;
        let starts_before = |candidate: &Segment| candidate.command.vmaddr <= command.vmaddr;
        let old_index = old.segments.iter().rposition(starts_before).unwrap();
        let old_command = &old.segments[old_index].command;
        let name = create_piece_name(old_command.seg_name(), piece_counts[old_index]);
        piece_counts[old_index] += 1;
        assert_eq!(command.seg_name(), slice_to_nul(&name));
        assert_eq!(command.maxprot, old_command.maxprot);
        assert_eq!(command.initprot, old_command.initprot);
        assert_eq!(command.flags, old_command.flags);
        assert_eq!(command.fileoff % PAGE, 0);
    }
    let is_text = |segment: &&Segment| segment.command.seg_name() == b"__TEXT";
    let text_segments: Vec<&Segment> = new.segments.iter().filter(is_text).collect();
    assert_eq!(text_segments.len(), 1);
    assert_eq!(text_segments[0].command.fileoff, 0);
}

fn assert_sections(original: &[u8], trimmed: &[u8], cuts: &[AddressRange]) {
    let new_sections = read_sections(trimmed);
    let mut part_count = 0;
    for old in read_sections(original) {
        let is_part = |new: &&section_64| {
            new.sectname == old.sectname
                && new.segname == old.segname
                && section_addresses(&old).contains(section_addresses(new))
        };
        let parts = new_sections.iter().filter(is_part).map(section_addresses);
        let parts: Vec<AddressRange> = parts.collect();
        assert_eq!(parts, subtract_cuts(section_addresses(&old), cuts));
        part_count += parts.len();
    }
    assert_eq!(part_count, new_sections.len());
}

fn assert_symbols(original: &[u8], trimmed: &[u8], cuts: &[AddressRange]) {
    let new_sections = read_sections(trimmed);
    for (old_symbol, symbol) in read_symbols(original).iter().zip(read_symbols(trimmed)) {
        let address = AddressRange::from_size(symbol.n_value, 1).unwrap();
        let is_removed = cuts.iter().any(|cut| cut.contains(address));
        assert_eq!(symbol.n_value, old_symbol.n_value);
        if symbol.n_type & N_TYPE == N_SECT && !is_removed {
            let section = &new_sections[usize::from(symbol.n_sect) - 1];
            assert!(section_addresses(section).contains(address));
        }
    }
}

fn assert_known_sections(original: &[u8], trimmed: &[u8]) {
    for section in [KnownSection::TrimTable, KnownSection::RemovableFeatureState] {
        let old = find_section(original, section);
        let new = find_section(trimmed, section);
        let size = old.size as usize;
        assert_eq!((new.address, new.size), (old.address, old.size));
        let old_bytes = &original[old.file_offset as usize..][..size];
        assert!(&trimmed[new.file_offset as usize..][..size] == old_bytes);
    }
}

fn assert_signature_room(trimmed: &[u8]) {
    let Some(command) = read_command_of::<linkedit_data_command>(trimmed, LC::CODE_SIGNATURE)
    else {
        return;
    };
    let size = MachoSigner::compute_signature_size(u64::from(command.dataoff));
    assert_eq!(command.datasize as usize, size);
    assert_eq!(command.dataoff as usize + size, trimmed.len());
    assert!(
        trimmed[command.dataoff as usize..]
            .iter()
            .all(|byte| *byte == 0)
    );
}

fn read_big_endian(bytes: &[u8], offset: usize) -> u32 {
    u32::from_be_bytes(bytes[offset..][..size_of::<u32>()].try_into().unwrap())
}

fn assert_ad_hoc_signature(signed: &[u8]) {
    const PAGE_SIZE: usize = 1 << 12;
    const HASH_SIZE: usize = 32;
    let command: linkedit_data_command = read_command_of(signed, LC::CODE_SIGNATURE).unwrap();
    let (hashed, signature) = signed.split_at(command.dataoff as usize);
    let parsed = parse(signed).unwrap();
    let linkedit = &parsed.segments[parsed.linkedit].command;
    assert_eq!(command.datasize as usize, signature.len());
    assert_eq!(linkedit.fileoff + linkedit.filesize, signed.len() as u64);

    assert_eq!(read_big_endian(signature, 0), 0xfade0cc0);
    assert_eq!(read_big_endian(signature, 4), command.datasize);
    assert_eq!(read_big_endian(signature, 8), 1);
    assert_eq!(read_big_endian(signature, 12), 0);
    let directory = &signature[read_big_endian(signature, 16) as usize..];
    assert_eq!(read_big_endian(directory, 0), 0xfade0c02);
    assert_eq!(read_big_endian(directory, 4) as usize, directory.len());
    assert_eq!(read_big_endian(directory, 12), 0x20002);
    assert_eq!(read_big_endian(directory, 32), command.dataoff);

    let hashes = &directory[read_big_endian(directory, 16) as usize..];
    let pages = hashed.chunks(PAGE_SIZE);
    assert_eq!(read_big_endian(directory, 28) as usize, pages.len());
    assert_eq!(hashes.len(), pages.len() * HASH_SIZE);
    for (page, expected) in pages.zip(hashes.chunks_exact(HASH_SIZE)) {
        let mut hash = [0; HASH_SIZE];
        bun_sha_hmac::sha::SHA256::hash(page, &mut hash);
        assert_eq!(hash, *expected);
    }
}

fn write_payload(template: &[u8], payload: &[u8], has_code: bool) -> Vec<u8> {
    write_program(
        template,
        payload,
        has_code.then_some(0..payload.len() as u64),
    )
}

fn write_program(template: &[u8], payload: &[u8], code: Option<Range<u64>>) -> Vec<u8> {
    let mut written = Vec::new();
    let mut file = MachoFile::init(template, payload.len()).unwrap();
    file.write_section(payload, code).unwrap();
    file.build_and_sign(&mut written).unwrap();
    written
}

fn read_payload_segments(bytes: &[u8]) -> Vec<Segment> {
    let segments = parse(bytes).unwrap().segments;
    let is_payload = |segment: &Segment| segment.command.seg_name().starts_with(b"__BUN");
    segments.into_iter().filter(is_payload).collect()
}

/// The payload as it is at run time, behind its length, and the pages of it that are executable.
fn read_payload(bytes: &[u8]) -> (Vec<u8>, Vec<Range<u64>>) {
    let segments = read_payload_segments(bytes);
    let start = segments[0].command.vmaddr;
    let mut contents = Vec::new();
    let mut executable = Vec::new();
    for Segment {
        command, sections, ..
    } in &segments
    {
        assert_eq!(command.vmaddr - start, contents.len() as u64);
        assert_eq!(command.filesize, command.vmsize);
        assert_eq!({ command.initprot }, command.maxprot);
        let [section] = &sections[..] else {
            panic!("a part of a payload is one section");
        };
        assert_eq!(section.addr, command.vmaddr);
        assert_eq!(u64::from(section.offset), command.fileoff);
        let range = command.fileoff as usize..(command.fileoff + command.filesize) as usize;
        contents.extend_from_slice(&bytes[range]);
        if command.initprot & PROT::EXECUTE != 0 {
            assert_eq!(command.initprot & PROT::WRITE, 0);
            executable.push(command.vmaddr - start..command.vmaddr - start + command.vmsize);
        }
    }
    let length = u64::from_le_bytes(*contents.first_chunk().unwrap()) as usize;
    (contents[8..8 + length].to_vec(), executable)
}

/// An x86-64 executable needs no signature, so it keeps that of its template.
fn assert_signed_where_needed(written: &[u8], template: &[u8]) {
    match architecture(template).unwrap() {
        Architecture::X86_64 => assert!(
            find_blob(written, LC::CODE_SIGNATURE) == find_blob(template, LC::CODE_SIGNATURE)
        ),
        Architecture::Aarch64 => assert_ad_hoc_signature(written),
    }
}

fn create_program(page_count: usize) -> Vec<u8> {
    let mut program: Vec<u8> = (0..page_count * PAGE as usize)
        .map(|index| (index / 64) as u8)
        .collect();
    program.truncate(program.len() - 100);
    program
}

fn pages_of_payload(start: u64, end: u64) -> Range<u64> {
    start * PAGE - 8..end * PAGE - 8
}

fn assert_removal_can_be_planned(bytes: &[u8]) {
    let parsed = parse(bytes).unwrap();
    assert!(compute_capacity(bytes, &parsed).is_ok());
}

fn assert_no_cuts(bytes: &[u8], reason: NoCutReason) {
    let model = cut_model(bytes);
    assert_eq!(
        model,
        CutModel::without_cuts(ExecutableFormat::MachO, CUT_ALIGNMENT, reason)
    );
    assert_eq!(model.max_cuts(), 0);
}

fn assert_payload_writer_accepts(trimmed: &[u8]) {
    let mut signed = Vec::new();
    let mut file = MachoFile::init(trimmed, 0).unwrap();
    file.write_section(&PAYLOAD, None).unwrap();
    file.build_and_sign(&mut signed).unwrap();
    assert_removal_can_be_planned(&signed);
}

fn remove_and_verify(original: &[u8], cuts: &[AddressRange]) -> Vec<u8> {
    let mut trimmed = original.to_vec();
    let mut image = ImageEditor::open(&mut trimmed).unwrap();
    image.remove_ranges(cuts, &[]).unwrap();
    assert_retained_bytes(original, &trimmed, cuts);
    assert_segments(original, &trimmed);
    assert_sections(original, &trimmed, cuts);
    assert_symbols(original, &trimmed, cuts);
    assert_known_sections(original, &trimmed);
    assert_eq!(unchanged_contents(&trimmed), unchanged_contents(original));
    assert_signature_room(&trimmed);
    assert_removal_can_be_planned(&trimmed);
    assert_payload_writer_accepts(&trimmed);
    trimmed
}

fn count_sections(bytes: &[u8]) -> usize {
    read_sections(bytes).len()
}

#[test]
fn reads_toy_headers() {
    for target in [Architecture::X86_64, Architecture::Aarch64] {
        assert_eq!(architecture(&toy_macho(target)), Ok(target));
    }
    let spans = mapped_spans(&toy()).unwrap();
    let addresses: Vec<AddressRange> = spans.iter().map(|span| span.addresses).collect();
    let file_pages: Vec<u64> = spans.iter().map(|span| span.file_offset / PAGE).collect();
    let expected = [cut(0, 95), cut(95, 104), cut(104, 105), cut(106, 107)];
    assert_eq!(addresses, expected);
    assert_eq!(file_pages, [0, 95, 104, 105]);
    assert_eq!(count_sections(&toy()), TOY_SECTION_COUNT);

    let model = cut_model(&toy());
    assert_eq!(model.format, ExecutableFormat::MachO);
    assert_eq!(model.alignment, CUT_ALIGNMENT);
    assert_eq!(
        model.capacity,
        CutCapacity::Cuts(HEADER_PAD / BYTES_PER_CUT)
    );
    let small_pad = create_toy(ToyOptions {
        header_pad: 100,
        ..LINKED_TOY
    });
    assert_no_cuts(&small_pad, NoCutReason::HeaderRoomExhausted);
}

#[test]
fn cuttable_spans_leave_out_headers_and_unsplittable_sections() {
    let segments = parse(&toy()).unwrap().segments;
    let text_start = segments[TEXT_INDEX].sections[TEXT_SECTION_INDEX].addr;
    let bss_start = segments[DATA_INDEX].sections[BSS_SECTION_INDEX].addr;
    let expected = [
        AddressRange {
            start: text_start,
            ..cut(0, 95)
        },
        cut(96, 104),
        AddressRange {
            end: bss_start,
            ..cut(104, 105)
        },
        cut(106, 107),
    ];
    assert_eq!(cut_model(&toy()).cuttable_spans, expected);
}

#[test]
fn chosen_cuts_leave_one_read_only_segment() {
    let removable =
        [cut(2, 4), cut(97, 98), cut(99, 101), cut(102, 104)].map(|range| RemovableBytes {
            range,
            contents: Contents::Data,
            can_be_cut: true,
            can_be_filled: true,
        });
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let original = toy_macho(architecture);
        let model = cut_model(&original);
        assert_eq!(model.spans_cut_only_at_end, [cut(95, 104)]);
        let plan = model.choose(&removable);
        assert_eq!(plan.cuts, [cut(2, 4), cut(102, 104)]);
        let trimmed = remove_and_verify(&original, &plan.cuts);
        let segments = parse(&trimmed).unwrap().segments;
        let is_read_only = |segment: &&Segment| segment.command.flags & SG_READ_ONLY != 0;
        assert_eq!(segments.iter().filter(is_read_only).count(), 1);
    }
}

#[test]
fn cuttable_spans_hold_every_removable_page() {
    let original = toy();
    let spans = cut_model(&original).cuttable_spans;
    for index in 0..107 {
        let page = cut(index, index + 1);
        let is_cuttable = spans.iter().any(|span| span.contains(page));
        let is_removable = remove_ranges(&mut original.clone(), &[page]).is_ok();
        assert_eq!(is_cuttable, is_removable, "page {index}");
    }
}

#[test]
fn cuts_split_segments_and_sections() {
    let four_cuts = [cut(2, 4), cut(86, 90), cut(97, 98), cut(99, 101)];
    let cases: [(&[AddressRange], usize, usize); 4] = [
        (&[cut(3, 5)], 7, 12),
        (&[cut(88, 89)], 7, 11),
        (&[cut(100, 101)], 7, 12),
        (&four_cuts, 10, 14),
    ];
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        for (cuts, segment_count, section_count) in cases {
            let trimmed = remove_and_verify(&toy_macho(architecture), cuts);
            assert_eq!(read_segment_names(&trimmed).len(), segment_count);
            assert_eq!(count_sections(&trimmed), section_count);
        }
    }
}

#[test]
fn pieces_take_segment_name() {
    let trimmed = remove_and_verify(&toy(), &[cut(2, 4), cut(86, 90), cut(99, 101)]);
    let expected: [&[u8]; 9] = [
        b"__PAGEZERO",
        b"__TEXT",
        b"__TEXT.1",
        b"__TEXT.2",
        b"__DATA_CONST",
        b"__DATA_CONST.1",
        b"__DATA",
        b"__BUN",
        b"__LINKEDIT",
    ];
    assert_eq!(read_segment_names(&trimmed), expected);
}

#[test]
fn code_is_found_in_every_piece() {
    let offset_in_code = |bytes: &[u8], address: u64| {
        let header = read_header(bytes).unwrap();
        let commands = &bytes[HEADER_SIZE..][..header.sizeofcmds as usize];
        bun_sys::macho::offset_in_code(header.ncmds, commands, address)
    };
    let cuts = [cut(2, 4), cut(86, 90), cut(99, 101)];
    let original = toy();
    let trimmed = remove_and_verify(&original, &cuts);
    let code = vm_addresses(&parse(&original).unwrap().segments[TEXT_INDEX].command);
    for index in 0..107 {
        let page = cut(index, index + 1);
        let is_removed = cuts.iter().any(|cut| cut.contains(page));
        for address in [page.start, page.end - 1] {
            let offset = code.contains(page).then(|| address - IMAGE_BASE);
            assert_eq!(offset_in_code(&original, address), offset);
            let offset = offset.filter(|_| !is_removed);
            assert_eq!(offset_in_code(&trimmed, address), offset);
        }
    }
    assert_eq!(offset_in_code(&trimmed, IMAGE_BASE - 1), None);
}

#[test]
fn second_removal_splits_pieces() {
    let (first, second) = (cut(3, 5), cut(8, 9));
    let once = remove_and_verify(&toy(), &[first]);
    let twice = remove_and_verify(&once, &[second]);
    assert_retained_bytes(&toy(), &twice, &[first, second]);
    assert_sections(&toy(), &twice, &[first, second]);
    let names = read_segment_names(&twice);
    let expected: [&[u8]; 3] = [b"__TEXT", b"__TEXT.1", b"__TEXT.1.1"];
    assert_eq!(names[TEXT_INDEX..][..3], expected);
}

#[test]
fn forty_cuts_grow_fixups() {
    let cuts: Vec<AddressRange> = (1..=40).map(|pair| cut(2 * pair, 2 * pair + 1)).collect();
    let fixups_size = |bytes: &[u8]| find_blob(bytes, LC::DYLD_CHAINED_FIXUPS).unwrap().len();
    let one_cut = remove_and_verify(&toy(), &cuts[..1]);
    assert_eq!(fixups_size(&one_cut), fixups_size(&toy()));
    let forty_cuts = remove_and_verify(&toy(), &cuts);
    assert_eq!(fixups_size(&forty_cuts), fixups_size(&toy()) + 160);
}

#[test]
fn removes_ranges_without_fixups_or_signature() {
    let unsigned = ToyOptions {
        architecture: Architecture::X86_64,
        has_signature: false,
        ..LINKED_TOY
    };
    let without_fixups = ToyOptions {
        has_fixups: false,
        ..LINKED_TOY
    };
    let without_either = ToyOptions {
        has_fixups: false,
        ..unsigned
    };
    let cuts = [cut(3, 5), cut(100, 101)];
    for options in [unsigned, without_fixups, without_either] {
        let original = create_toy(options);
        assert_eq!(cut_model(&original).max_cuts(), HEADER_PAD / BYTES_PER_CUT);
        remove_and_verify(&original, &cuts);
    }
    let original = create_toy(without_either);
    let trimmed = remove_and_verify(&original, &cuts);
    assert_eq!(trimmed.len() + 3 * PAGE as usize, original.len());
}

#[test]
fn symbols_follow_dropped_section() {
    let symbols = read_symbols(&remove_and_verify(&toy(), &[cut(88, 93)]));
    let ordinals: Vec<u8> = symbols.iter().map(|symbol| symbol.n_sect).collect();
    assert_eq!(ordinals, [1, 1, 2, 7, 8, 0]);
}

#[test]
fn empty_section_inside_cut_is_dropped() {
    let mut original = toy();
    let make_empty = |section: &mut section_64| section.size = 0;
    edit_section(&mut original, TEXT_INDEX, CSTRING_SECTION_INDEX, make_empty);
    let count_after = |cut: AddressRange| {
        let mut trimmed = original.clone();
        remove_ranges(&mut trimmed, &[cut]).unwrap();
        count_sections(&trimmed)
    };
    assert_eq!(count_after(cut(88, 89)), TOY_SECTION_COUNT - 1);
    assert_eq!(count_after(cut(3, 5)), TOY_SECTION_COUNT + 1);
}

#[test]
fn piece_names_fit_sixteen_bytes() {
    let name = create_piece_name;
    assert_eq!(&name(b"__TEXT", 0), b"__TEXT\0\0\0\0\0\0\0\0\0\0");
    assert_eq!(&name(b"__TEXT", 2), b"__TEXT.2\0\0\0\0\0\0\0\0");
    assert_eq!(&name(b"__DATA_CONST", 100), b"__DATA_CONST.100");
    assert_eq!(&name(b"__DATA_CONST", 1000), b"__DATA_CONS.1000");
}

#[test]
fn rejects_unremovable_cuts() {
    let remove = |cut: AddressRange| remove_ranges(&mut toy(), &[cut]);
    assert_eq!(remove(cut(95, 96)), Err(ImageError::SectionCannotBeSplit));
    assert_eq!(remove(cut(104, 105)), Err(ImageError::SectionCannotBeSplit));
    assert_eq!(remove(cut(0, 1)), Err(ImageError::CutHoldsHeaders));
    assert_eq!(remove(cut(105, 106)), Err(ImageError::CutNotFileBacked));
}

#[test]
fn header_room_limits_cuts() {
    let original = create_toy(ToyOptions {
        header_pad: 2 * BYTES_PER_CUT,
        ..LINKED_TOY
    });
    let cuts = [cut(3, 4), cut(6, 7), cut(9, 10)];
    assert_eq!(cut_model(&original).max_cuts(), 2);
    let trimmed = remove_and_verify(&original, &cuts[..2]);
    assert_no_cuts(&trimmed, NoCutReason::HeaderRoomExhausted);
    let too_many = remove_ranges(&mut original.clone(), &cuts);
    assert_eq!(too_many, Err(ImageError::HeaderRoomExhausted));
}

#[test]
fn section_ordinals_limit_cuts() {
    let free_ordinals = 5;
    let original = create_toy(ToyOptions {
        filler_section_count: (MAX_SECTIONS - TOY_SECTION_COUNT - free_ordinals) as u64,
        ..LINKED_TOY
    });
    let cuts: Vec<AddressRange> = (2..8).map(|pair| cut(2 * pair, 2 * pair + 1)).collect();
    assert!(cuts.len() > free_ordinals && cuts.len() < HEADER_PAD / BYTES_PER_CUT);
    assert_eq!(cut_model(&original).max_cuts(), free_ordinals);

    let mut trimmed = original.clone();
    remove_ranges(&mut trimmed, &cuts[..free_ordinals]).unwrap();
    assert_eq!(count_sections(&trimmed), MAX_SECTIONS);
    assert_no_cuts(&trimmed, NoCutReason::HeaderRoomExhausted);
    let too_many = remove_ranges(&mut original.clone(), &cuts);
    assert_eq!(too_many, Err(ImageError::HeaderRoomExhausted));
}

#[test]
fn malformed_files_are_rejected() {
    let edits: [fn(&mut Vec<u8>); 7] = [
        |bytes| {
            edit_struct(bytes, 0, |header: &mut mach_header_64| {
                header.sizeofcmds = u32::MAX
            })
        },
        |bytes| edit_segment(bytes, PAGEZERO_INDEX, |segment| segment.cmdsize = 4),
        |bytes| edit_segment(bytes, TEXT_INDEX, |segment| segment.nsects += 1),
        |bytes| {
            let move_offset = |section: &mut section_64| section.offset += PAGE as u32;
            edit_section(bytes, TEXT_INDEX, TRIM_TABLE_SECTION_INDEX, move_offset);
        },
        |bytes| {
            let make_regular = |section: &mut section_64| section.flags = S_REGULAR;
            edit_section(bytes, DATA_INDEX, BSS_SECTION_INDEX, make_regular);
        },
        |bytes| {
            let leave_segment = |section: &mut section_64| section.size = 96 * PAGE;
            edit_section(bytes, TEXT_INDEX, TEXT_SECTION_INDEX, leave_segment);
        },
        |bytes| {
            let overflow = |section: &mut section_64| section.size = u64::MAX;
            edit_section(bytes, TEXT_INDEX, TEXT_SECTION_INDEX, overflow);
        },
    ];
    for edit in edits {
        let mut bytes = toy();
        edit(&mut bytes);
        assert_eq!(mapped_spans(&bytes), Err(ImageError::MalformedHeaders));
        assert_no_cuts(&bytes, NoCutReason::HeadersUnreadable);
        let result = remove_ranges(&mut bytes, &[cut(3, 5)]);
        assert_eq!(result, Err(ImageError::MalformedHeaders));
    }
}

#[test]
fn unsupported_files_have_no_cuts() {
    type DataCommand = linkedit_data_command;
    let cases: [(fn(&mut Vec<u8>), ImageError); 10] = [
        (
            |bytes| retype_uuid_command(bytes, UNKNOWN_COMMAND),
            ImageError::UnknownLoadCommand,
        ),
        (
            |bytes| retype_uuid_command(bytes, LC::DYLD_INFO_ONLY),
            ImageError::UnsupportedFixups,
        ),
        (
            |bytes| edit_fixups_header(bytes, |header| header.fixups_version = 1),
            ImageError::UnsupportedFixups,
        ),
        (
            |bytes| {
                let retype = |trie: &mut DataCommand| trie.cmd = LC::DYLD_CHAINED_FIXUPS;
                edit_command(bytes, LC::DYLD_EXPORTS_TRIE, retype);
            },
            ImageError::MalformedHeaders,
        ),
        (
            |bytes| {
                edit_command(bytes, LC::SYMTAB, |table: &mut symtab_command| {
                    table.stroff = 8
                })
            },
            ImageError::MalformedHeaders,
        ),
        (
            |bytes| {
                let leave_linkedit = |starts: &mut DataCommand| starts.dataoff = PAGE as u32;
                edit_command(bytes, LC::FUNCTION_STARTS, leave_linkedit);
            },
            ImageError::MalformedHeaders,
        ),
        (
            |bytes| {
                let shorten = |signature: &mut DataCommand| signature.datasize -= 16;
                edit_command(bytes, LC::CODE_SIGNATURE, shorten);
            },
            ImageError::MalformedHeaders,
        ),
        (
            |bytes| bytes.extend_from_slice(&[0; 16]),
            ImageError::MalformedHeaders,
        ),
        (
            |bytes| {
                let add_relocation = |section: &mut section_64| section.nreloc = 1;
                edit_section(bytes, TEXT_INDEX, TEXT_SECTION_INDEX, add_relocation);
            },
            ImageError::MalformedHeaders,
        ),
        (
            |bytes| {
                let add_relocations_offset = |section: &mut section_64| section.reloff = 8;
                edit_section(
                    bytes,
                    TEXT_INDEX,
                    TEXT_SECTION_INDEX,
                    add_relocations_offset,
                );
            },
            ImageError::MalformedHeaders,
        ),
    ];
    for (edit, error) in cases {
        let mut bytes = toy();
        edit(&mut bytes);
        assert!(mapped_spans(&bytes).is_ok());
        assert_no_cuts(&bytes, NoCutReason::HeadersUnreadable);
        assert_eq!(remove_ranges(&mut bytes, &[cut(3, 5)]), Err(error));
    }
}

#[test]
fn cut_files_are_signed_on_both_architectures() {
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let mut template = toy_macho(architecture);
        remove_ranges(&mut template, &[cut(3, 5)]).unwrap();
        for has_code in [false, true] {
            assert_ad_hoc_signature(&write_payload(&template, &PAYLOAD, has_code));
            assert_ad_hoc_signature(&write_payload(&template, &[7; 8], has_code));
        }
    }
}

#[test]
fn only_the_pages_that_hold_code_are_executable() {
    let program = create_program(7);
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let template = toy_macho(architecture);
        let written = write_program(&template, &program, Some(pages_of_payload(2, 5)));
        assert!(read_payload(&written) == (program.clone(), vec![2 * PAGE..5 * PAGE]));
        assert_signed_where_needed(&written, &template);
        assert_removal_can_be_planned(&written);

        let names = read_segment_names(&written);
        let expected: [&[u8]; 4] = [b"__BUN", b"__BUN_CODE", b"__BUN_DATA", b"__LINKEDIT"];
        assert_eq!(names[names.len() - 4..], expected);
        let sections = read_sections(&written);
        let names: Vec<&[u8]> = sections.iter().map(section_64::sect_name).collect();
        let expected: [&[u8]; 3] = [b"__bun_data", b"__bun_code", b"__bun_data"];
        assert_eq!(names[names.len() - 3..], expected);

        let without_code = write_program(&template, &program, None);
        assert!(read_payload(&without_code) == (program.clone(), Vec::new()));
        assert_eq!(read_payload_segments(&without_code).len(), 1);
    }
}

#[test]
fn pages_that_hold_code_and_data_are_executable() {
    let program = create_program(6);
    let write = |code: Range<u64>| {
        let (payload, executable) = read_payload(&write_program(&toy(), &program, Some(code)));
        assert!(payload == program);
        executable
    };
    assert_eq!(write(PAGE + 100..3 * PAGE + 100), [PAGE..4 * PAGE]);
    let end = program.len() as u64;
    assert_eq!(
        write(pages_of_payload(4, 5).start..end),
        [4 * PAGE..6 * PAGE]
    );
    assert_eq!(write(100..200), [0..6 * PAGE]);
}

#[test]
fn file_without_room_for_segments_has_one_executable_segment() {
    let program = create_program(6);
    for (header_pad, segment_count) in [(2 * BYTES_PER_CUT - 1, 1), (2 * BYTES_PER_CUT, 3)] {
        let template = create_toy(ToyOptions {
            header_pad,
            ..LINKED_TOY
        });
        let written = write_program(&template, &program, Some(pages_of_payload(2, 3)));
        assert!(read_payload(&written).0 == program);
        assert_eq!(read_payload_segments(&written).len(), segment_count);
        assert_ad_hoc_signature(&written);
    }
}

#[test]
fn file_that_is_not_signed_is_split() {
    let program = create_program(6);
    for has_signature in [false, true] {
        let template = create_toy(ToyOptions {
            architecture: Architecture::X86_64,
            has_signature,
            ..LINKED_TOY
        });
        let with_bytes_behind = [&template[..], &[9; 100]].concat();
        for template in [&template, &with_bytes_behind] {
            let written = write_program(template, &program, Some(pages_of_payload(2, 3)));
            assert!(read_payload(&written) == (program.clone(), vec![2 * PAGE..3 * PAGE]));
            assert_removal_can_be_planned(&written);
            let signature = find_blob(template, LC::CODE_SIGNATURE);
            assert!(find_blob(&written, LC::CODE_SIGNATURE) == signature);
            let again = write_program(&written, &program, Some(pages_of_payload(1, 4)));
            assert!(read_payload(&again) == (program.clone(), vec![PAGE..4 * PAGE]));
            assert!(find_blob(&again, LC::CODE_SIGNATURE) == signature);
        }
    }
}

#[test]
fn file_that_cannot_be_split_is_refused() {
    let program = create_program(6);
    let mut template = toy();
    edit_section(&mut template, TEXT_INDEX, TEXT_SECTION_INDEX, |section| {
        section.nreloc = 1;
    });
    let mut file = MachoFile::init(&template, program.len()).unwrap();
    assert_eq!(
        file.write_section(&program, Some(pages_of_payload(2, 3))),
        Err(MachoError::Image(ImageError::MalformedHeaders))
    );
    let mut file = MachoFile::init(&template, program.len()).unwrap();
    assert_eq!(file.write_section(&program, None), Ok(()));
}

#[test]
fn cuts_leave_room_for_the_segments_of_code() {
    let mut template = toy();
    let mut editor = ImageEditor::open(&mut template).unwrap();
    let max_cuts = editor.cut_model().max_cuts();
    editor.keep_room_for_code();
    assert_eq!(editor.cut_model().max_cuts(), max_cuts - 2);
}

#[test]
fn empty_segments_hold_the_room_for_native_code() {
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let template = toy_macho(architecture);
        let mut held = template.clone();
        prepare_for_native_code(&mut held, true).unwrap();
        assert!(cut_model(&held).max_cuts() + 3 <= cut_model(&template).max_cuts());
        remove_ranges(&mut held, &[cut(3, 5)]).unwrap();
        prepare_for_native_code(&mut held, false).unwrap();

        let mut expected = template.clone();
        remove_ranges(&mut expected, &[cut(3, 5)]).unwrap();
        let program = create_program(4);
        let [held, expected] = [held, expected].map(|it| write_program(&it, &program, None));
        assert_eq!(read_segment_names(&held), read_segment_names(&expected));
        assert!(read_payload(&held) == read_payload(&expected));
        assert_eq!(unchanged_contents(&held), unchanged_contents(&expected));
        assert_ad_hoc_signature(&held);
    }
}

#[test]
fn executable_with_code_is_a_template() {
    let (large, small) = (create_program(9), create_program(4));
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let template = toy_macho(architecture);
        let first = write_program(&template, &large, Some(pages_of_payload(3, 8)));
        let again = write_program(&first, &small, Some(pages_of_payload(1, 2)));
        assert!(read_payload(&again) == (small.clone(), vec![PAGE..2 * PAGE]));
        assert_signed_where_needed(&again, &template);
        let third = write_program(&again, &large, Some(pages_of_payload(3, 8)));
        assert!(read_payload(&third) == read_payload(&first));
        assert_eq!(read_segment_names(&third), read_segment_names(&first));
        assert_signed_where_needed(&third, &template);

        assert_eq!(
            read_segment_names(&third).len(),
            read_segment_names(&template).len() + 2
        );

        let without_code = write_program(&first, &small, None);
        assert!(read_payload(&without_code) == (small.clone(), Vec::new()));
        assert_eq!(
            read_segment_names(&without_code),
            read_segment_names(&template)
        );
        assert_eq!(
            read_sections(&without_code).len(),
            read_sections(&template).len()
        );
        assert_signed_where_needed(&without_code, &template);
    }
}

#[test]
fn symbols_of_code_are_in_its_section() {
    let program = create_program(6);
    let template = toy();
    let ordinal = read_sections(&template).len() as u8;
    let address = read_payload_segments(&template)[0].command.vmaddr + 2 * PAGE;
    let mut with_symbol = template.clone();
    let table: symtab_command = read_command_of(&with_symbol, LC::SYMTAB).unwrap();
    edit_struct(
        &mut with_symbol,
        table.symoff as usize,
        |symbol: &mut nlist_64| {
            symbol.n_sect = ordinal;
            symbol.n_value = address;
        },
    );
    let written = write_program(&with_symbol, &program, Some(pages_of_payload(2, 3)));
    let symbols = read_symbols(&written);
    assert_eq!(symbols[0].n_sect, ordinal + 1);
    let others = read_symbols(&template);
    let ordinals = |symbols: &[nlist_64]| -> Vec<u8> {
        symbols[1..].iter().map(|symbol| symbol.n_sect).collect()
    };
    assert_eq!(ordinals(&symbols), ordinals(&others));
}

#[test]
fn cut_file_signature_covers_large_payload() {
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let mut template = toy_macho(architecture);
        remove_ranges(&mut template, &[cut(3, 5)]).unwrap();
        let payload = vec![7; 2 * template.len()];
        let written = write_payload(&template, &payload, true);
        let command: linkedit_data_command = read_command_of(&written, LC::CODE_SIGNATURE).unwrap();
        let old_size = find_blob(&template, LC::CODE_SIGNATURE).unwrap().len();
        let size = MachoSigner::compute_signature_size(u64::from(command.dataoff));
        assert!(command.dataoff as usize > payload.len());
        assert!(size > 2 * old_size);
        assert_eq!(command.datasize as usize, size);
        assert_ad_hoc_signature(&written);
    }
}

#[test]
fn uncut_x86_64_file_keeps_template_signature() {
    let template = toy_macho(Architecture::X86_64);
    for has_code in [false, true] {
        let written = write_payload(&template, &PAYLOAD, has_code);
        let signature = find_blob(&written, LC::CODE_SIGNATURE).unwrap();
        assert_eq!(Some(signature), find_blob(&template, LC::CODE_SIGNATURE));
    }
}

#[test]
fn unsigned_x86_64_file_stays_unsigned() {
    let mut template = create_toy(ToyOptions {
        architecture: Architecture::X86_64,
        has_signature: false,
        ..LINKED_TOY
    });
    remove_ranges(&mut template, &[cut(3, 5)]).unwrap();
    let written = write_payload(&template, &PAYLOAD, true);
    let parsed = parse(&written).unwrap();
    let linkedit = &parsed.segments[parsed.linkedit].command;
    assert!(find_blob(&written, LC::CODE_SIGNATURE).is_none());
    assert_eq!(linkedit.fileoff + linkedit.filesize, written.len() as u64);
}

#[cfg(not(windows))]
mod files {
    use super::*;
    use crate::mapped_file::tests::TemporaryFile;
    use crate::mapped_file::{FileBytes, MappedFile};

    fn sign_in_memory(template: &[u8], cuts: &[AddressRange]) -> Vec<u8> {
        let mut template = template.to_vec();
        let mut signed = Vec::new();
        remove_ranges(&mut template, cuts).unwrap();
        let mut file = MachoFile::init(&template, PAYLOAD.len()).unwrap();
        file.write_section(&PAYLOAD, None).unwrap();
        file.build_and_sign(&mut signed).unwrap();
        signed
    }

    fn sign_into(
        name: &str,
        template: &[u8],
        cuts: &[AddressRange],
        held: Option<&[u8]>,
    ) -> Vec<u8> {
        let template_file = TemporaryFile::create(&format!("{name}-template"), template);
        let output = TemporaryFile::create(&format!("{name}-output"), held.unwrap_or(&[]));
        let room = |size| MachoFile::room_for(size, PAYLOAD.len(), 0);
        let mapped = MappedFile::open_with_room(&template_file.0, room).unwrap();
        let mut bytes = FileBytes::Mapping(mapped);
        remove_ranges(&mut bytes, cuts).unwrap();
        let mut file = MachoFile::over(bytes).unwrap();
        file.write_section(&PAYLOAD, None).unwrap();
        let flags = bun_sys::O::RDWR | bun_sys::O::CLOEXEC;
        let output_file = bun_sys::File::open(&output.0, flags, 0).unwrap();
        let written = file
            .build_and_sign_into(&output_file, held.is_some())
            .unwrap();
        assert!(template_file.read() == template);
        let mut signed = output.read();
        signed.truncate(written);
        signed
    }

    #[test]
    fn mapped_template_is_signed_like_a_vector() {
        for architecture in [Architecture::X86_64, Architecture::Aarch64] {
            let template = toy_macho(architecture);
            let expected = sign_in_memory(&template, &[]);
            assert!(sign_into("whole", &template, &[], None) == expected);
            assert!(sign_into("held", &template, &[], Some(&template)) == expected);
        }
    }

    #[test]
    fn what_the_file_holds_is_not_written_again() {
        let template = toy();
        let expected = sign_in_memory(&template, &[]);
        let payload = find_section(&template, KnownSection::Payload).file_offset as usize;
        let untouched = 2 * PAGE as usize..payload;
        let mut held = template.clone();
        held[untouched.clone()].fill(0xEE);
        let signed = sign_into("marked", &template, &[], Some(&held));
        assert!(signed[untouched.clone()].iter().all(|byte| *byte == 0xEE));
        assert!(signed[..untouched.start] == expected[..untouched.start]);
        assert!(signed[untouched.end..] == expected[untouched.end..]);
    }

    #[test]
    fn cut_mapping_is_signed_like_a_cut_vector() {
        let cuts = [cut(3, 5)];
        for architecture in [Architecture::X86_64, Architecture::Aarch64] {
            let template = toy_macho(architecture);
            let signed = sign_into("cut", &template, &cuts, None);
            assert!(signed == sign_in_memory(&template, &cuts));
            assert_ad_hoc_signature(&signed);
        }
    }
}

#[test]
fn native_code_gets_segments_behind_the_payload() {
    let bytes = [9; 4 * PAGE as usize];
    let native = NativeCode {
        bytes: &bytes,
        code: PAGE,
        data: 3 * PAGE,
        end: 9 * PAGE,
    };
    let write = |template: &[u8], cuts: &[AddressRange], native: Option<NativeCode<'_>>| {
        let (mut template, mut signed) = (template.to_vec(), Vec::new());
        prepare_for_native_code(&mut template, native.is_some()).unwrap();
        remove_ranges(&mut template, cuts).unwrap();
        let mut file = MachoFile::init(&template, PAYLOAD.len()).unwrap();
        let address = file.native_code_address(PAYLOAD.len() as u64).unwrap();
        file.write_sections(&PAYLOAD, None, native).unwrap();
        file.build_and_sign(&mut signed).unwrap();
        assert_removal_can_be_planned(&signed);
        let fixups = find_blob(&signed, LC::DYLD_CHAINED_FIXUPS).unwrap();
        let segments = parse(&signed).unwrap().segments;
        assert_eq!(
            read_struct::<u32>(&fixups[32..]) as usize,
            segments.len(),
            "the loader compares the two"
        );
        let payload = (segments.iter()).position(|it| it.command.seg_name() == b"__BUN");
        let found: Vec<_> = (segments[payload.unwrap() + 1..].iter())
            .map(|it| {
                let it = &it.command;
                let sizes = (it.filesize / PAGE, it.vmsize / PAGE);
                let at = it.vmaddr.wrapping_sub(address) / PAGE;
                (it.seg_name().to_vec(), at, sizes, it.initprot, it.maxprot)
            })
            .collect();
        (signed, address, found)
    };
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let template = toy_macho(architecture);
        let (signed, address, found) = write(&template, &[cut(3, 5)], Some(native));
        let expected = [
            (b"__C_CONST".to_vec(), 0, (1, 1), 1, 1),
            (b"__C_TEXT".to_vec(), 1, (2, 2), 5, 5),
            (b"__C_DATA".to_vec(), 3, (1, 6), 3, 3),
        ];
        assert_eq!(found[..3], expected);
        assert_eq!((&found[3].0[..], found[3].1), (SEG_LINKEDIT, 9));
        let loaded = AddressRange::from_size(address, 4 * PAGE).unwrap();
        for page in (loaded.start..loaded.end).step_by(PAGE as usize) {
            let page = AddressRange::from_size(page, PAGE).unwrap();
            assert!(read_addresses(&signed, page) == Some(&bytes[..PAGE as usize]));
        }
        assert_eq!(unchanged_contents(&signed), unchanged_contents(&template));

        assert_eq!(write(&signed, &[], Some(native)).2, found);
        let (plain, _, found) = write(&signed, &[], None);
        assert_eq!((found.len(), found[0].1), (1, 4));
        let (_, _, found) = write(&plain, &[], Some(native));
        assert_eq!(found[..3], expected);
    }
}

#[test]
fn native_code_follows_a_payload_that_is_split() {
    let (bytes, program) = ([9; 3 * PAGE as usize], create_program(6));
    let native = NativeCode {
        bytes: &bytes,
        code: PAGE,
        data: 2 * PAGE,
        end: 5 * PAGE,
    };
    let write = |template: &[u8], native: Option<NativeCode<'_>>| {
        let (mut template, mut written) = (template.to_vec(), Vec::new());
        prepare_for_native_code(&mut template, native.is_some()).unwrap();
        let mut file = MachoFile::init(&template, program.len()).unwrap();
        let code = 2 * PAGE - 8..4 * PAGE - 8;
        file.write_sections(&program, Some(code), native).unwrap();
        file.build_and_sign(&mut written).unwrap();
        written
    };
    let segments = |bytes: &[u8]| -> Vec<_> {
        let all = parse(bytes).unwrap().segments;
        let first = all.iter().position(|it| it.command.seg_name() == b"__BUN");
        let commands = all[first.unwrap()..].iter().map(|it| &it.command);
        let pages = |it: &segment_command_64| (it.filesize / PAGE, it.vmsize / PAGE);
        (commands.take_while(|it| it.seg_name() != SEG_LINKEDIT))
            .map(|it| (it.seg_name().to_vec(), pages(it), it.initprot))
            .collect()
    };
    let expected = [
        (b"__BUN".to_vec(), (2, 2), 1),
        (b"__BUN_CODE".to_vec(), (2, 2), 5),
        (b"__BUN_DATA".to_vec(), (2, 2), 1),
        (b"__C_CONST".to_vec(), (1, 1), 1),
        (b"__C_TEXT".to_vec(), (1, 1), 5),
        (b"__C_DATA".to_vec(), (1, 3), 3),
    ];
    for architecture in [Architecture::X86_64, Architecture::Aarch64] {
        let template = toy_macho(architecture);
        let both = write(&template, Some(native));
        assert_eq!(segments(&both), expected);
        assert_eq!(read_payload(&both).0, program);
        assert_eq!(unchanged_contents(&both), unchanged_contents(&template));
        assert_eq!(segments(&write(&both, Some(native))), expected);
        let without = write(&both, None);
        assert_eq!(segments(&without).len(), 3);
        assert_eq!(read_payload(&without).0, program);
        let plain = write(&template, None);
        assert_eq!(segments(&write(&plain, Some(native))), expected);
        let longer = [&template[..], b"what no segment holds"].concat();
        assert!(write(&longer, Some(native)) == both);
    }
}

#[test]
fn payload_writer_rejects_unknown_command() {
    let mut template = toy();
    assert!(PAYLOAD.len() as u64 > find_section(&template, KnownSection::Payload).size);
    assert_payload_writer_accepts(&template);
    retype_uuid_command(&mut template, UNKNOWN_COMMAND);
    let mut file = MachoFile::init(&template, PAYLOAD.len()).unwrap();
    assert!(file.write_section(&PAYLOAD, None).is_err());
}
