use core::mem::size_of;

// `std.macho` types ported locally (see macho_types.rs).
use crate::align_up as align_size;
use crate::image::{ImageError, KnownSection};
use crate::macho_ranges::{
    CUT_ALIGNMENT, OldSignature, begins_native_segments, native_segment_commands,
};
use crate::macho_types as macho;
use crate::macho_types::{BlobIndex, CodeDirectory, CommandKind, SuperBlob, command_kind};
use crate::mapped_file::{Blocks, FileBytes, ReadOnce};
use crate::native_code::{NativeCode, offset_behind_payload};
use crate::{read_struct, write_struct};

use bun_core::env_var::feature_flag;

const SEGNAME_BUN: [u8; 16] = *b"__BUN\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00";
const SECTNAME: [u8; 16] = *b"__bun\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00";
const _: () = assert!(is_padded_name(
    &SEGNAME_BUN,
    KnownSection::Payload.names().macho_segment
));
const _: () = assert!(is_padded_name(
    &SECTNAME,
    KnownSection::Payload.names().macho_section
));

const fn is_padded_name(padded: &[u8; 16], name: &[u8]) -> bool {
    if name.len() >= padded.len() {
        return false;
    }
    let mut index = 0;
    while index < name.len() {
        if padded[index] != name[index] {
            return false;
        }
        index += 1;
    }
    padded[name.len()] == 0
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, thiserror::Error, strum::IntoStaticStr)]
pub enum MachoError {
    #[error("InvalidObject")]
    InvalidObject,
    #[error("MissingLinkeditSegment")]
    MissingLinkeditSegment,
    #[error("OffsetOutOfRange")]
    OffsetOutOfRange,
    #[error("OffsetOverflow")]
    OffsetOverflow,
    #[error("InvalidLinkeditOffset")]
    InvalidLinkeditOffset,
    #[error("OverlappingSegments")]
    OverlappingSegments,
    #[error("MissingRequiredSegment")]
    MissingRequiredSegment,
    #[error("OutOfMemory")]
    OutOfMemory,
    /// A shifted `__LINKEDIT` load command offset no longer fits the u32 Mach-O stores.
    #[error("executable would exceed 4 GiB (Mach-O load commands store 32-bit file offsets)")]
    ExecutableTooLarge,
    #[error("cannot move the file offsets of unknown Mach-O load command {0:#x}")]
    UnknownLoadCommand(u32),
    #[error(transparent)]
    Image(#[from] ImageError),
}
bun_core::oom_from_alloc!(MachoError);

pub struct MachoFile {
    pub(crate) header: macho::mach_header_64,
    pub(crate) data: FileBytes,
    pub(crate) segment: macho::segment_command_64,
    pub(crate) section: macho::section_64,
}

/// Expands to one `shift_one` call per named field.
macro_rules! shift_fields {
    ($shifter:expr, $value:expr, $($field:ident),+ $(,)?) => {{
        $( $shifter.shift_one(&mut $value.$field)?; )+
    }};
}

/// Read the `T` at the start of `command`, let `edit` change it, and write it back.
fn edit_command<T: bun_core::Pod>(
    command: &mut [u8],
    edit: impl FnOnce(&mut T) -> Result<(), MachoError>,
) -> Result<(), MachoError> {
    let mut value: T = bun_core::read_prefix(command).ok_or(MachoError::InvalidObject)?;
    edit(&mut value)?;
    write_struct(command, &value);
    Ok(())
}

/// Read and validate the `mach_header_64` at the start of `obj`.
/// `--compile-executable-path` accepts arbitrary files, so reject inputs too
/// short for the header or whose load-command table runs past EOF; callers
/// slice `obj[header_size..][..header.sizeofcmds]` on the returned header.
fn read_macho_header(obj: &[u8]) -> Result<macho::mach_header_64, MachoError> {
    let header_size = size_of::<macho::mach_header_64>();
    if obj.len() < header_size {
        return Err(MachoError::InvalidObject);
    }
    let header: macho::mach_header_64 = read_struct(&obj[..header_size]);
    let cmds_end = (header.sizeofcmds as usize)
        .checked_add(header_size)
        .ok_or(MachoError::InvalidObject)?;
    if cmds_end > obj.len() {
        return Err(MachoError::InvalidObject);
    }
    Ok(header)
}

impl MachoFile {
    pub fn init(
        obj_file: &[u8],
        blob_to_embed_length: usize,
    ) -> Result<Box<MachoFile>, MachoError> {
        read_macho_header(obj_file)?;

        let size_with_blob = obj_file.len() + blob_to_embed_length;
        let signature_capacity =
            MachoSigner::compute_signature_size(size_with_blob as u64) + (1 << 16);
        let mut data: Vec<u8> = Vec::with_capacity(size_with_blob + signature_capacity);
        bun_core::vec::append_with(&mut data, usize::MAX, |spare| {
            bun_core::append_in_parallel(spare, obj_file);
        });

        MachoFile::over(FileBytes::Vector(data))
    }

    /// How many bytes a payload, the symbols of its code and a signature add to a template at the most.
    pub fn room_for(template_size: usize, payload_size: usize, symbols_size: usize) -> usize {
        let size = template_size + payload_size + 2 * symbols_size + (1 << 16);
        size - template_size + MachoSigner::compute_signature_size(size as u64) + (1 << 16)
    }

    pub fn over(data: FileBytes) -> Result<Box<MachoFile>, MachoError> {
        Ok(Box::new(MachoFile {
            header: read_macho_header(&data)?,
            data,
            segment: bun_core::ffi::zeroed(),
            section: bun_core::ffi::zeroed(),
        }))
    }

    /// As the load commands count.
    pub fn native_code_address(&self, payload_length: u64) -> Option<u64> {
        let segments = self
            .iterator()
            .filter(|it| it.hdr.cmd == macho::LC::SEGMENT_64);
        let mut segments = segments.filter_map(|it| it.cast::<macho::segment_command_64>());
        let payload = segments.find(|it| it.seg_name() == b"__BUN")?;
        Some(payload.vmaddr + offset_behind_payload(payload_length, CUT_ALIGNMENT))
    }

    #[cfg(test)]
    pub(crate) fn write_section(
        &mut self,
        data: &[u8],
        code: Option<core::ops::Range<u64>>,
    ) -> Result<(), MachoError> {
        self.write_sections(data, code, None)
    }

    /// Writes the payload, behind its length. `code`: where it holds compiled code. The pages that do are a segment of
    /// their own then, and executable; in a file whose load commands leave no room for that, the one segment is.
    /// `native`: for a template that `prepare_for_native_code` has seen to.
    pub fn write_sections(
        &mut self,
        data: &[u8],
        code: Option<core::ops::Range<u64>>,
        native: Option<NativeCode<'_>>,
    ) -> Result<(), MachoError> {
        let has_code = code.is_some();
        // The template may be an executable with compiled code.
        let is_split = self
            .iterator()
            .filter(|entry| entry.cmd() == macho::LC::SEGMENT_64)
            .filter_map(|entry| entry.cast::<macho::segment_command_64>())
            .any(|segment| segment.seg_name() == b"__BUN_CODE");
        if is_split {
            let signature = self.use_of_old_signature();
            crate::macho_ranges::join_payload(&mut self.data, signature)?;
            self.header = read_macho_header(&self.data)?;
        }
        let blob_alignment: u64 = CUT_ALIGNMENT;
        const PAGE_SIZE: u64 = 1 << 12;
        const HASH_SIZE: usize = 32; // SHA256 = 32 bytes
        let should_sign = self.should_sign();

        let header_size = size_of::<u64>() as u64;
        let total_size = header_size + data.len() as u64;
        let native_at = align_size(total_size, blob_alignment);
        let mut aligned_size = native_at + native.map_or(0, |it| it.bytes.len() as u64);
        let mut native_commands_at: Option<usize> = None;

        // Look for existing __BUN,__BUN section

        let mut original_fileoff: u64 = 0;
        let mut original_data_end: u64 = 0;
        let mut original_segsize: u64 = blob_alignment;

        // Use an index instead of a pointer to avoid issues with resizing the arraylist later.
        let mut code_sign_cmd_idx: Option<usize> = None;
        let mut linkedit_seg_idx: Option<usize> = None;

        let mut found_bun = false;

        for entry in self.command_ranges() {
            let cmd: macho::load_command = read_struct(&self.data[entry.clone()]);
            match cmd.cmd {
                macho::LC::SEGMENT_64 => {
                    let command: macho::segment_command_64 =
                        bun_core::read_prefix(&self.data[entry.clone()])
                            .ok_or(MachoError::InvalidObject)?;
                    if command.seg_name() == b"__BUN" {
                        if command.nsects > 0 {
                            let section_offset = entry.start;
                            let sections_base =
                                section_offset + size_of::<macho::segment_command_64>();
                            let sect_sz = size_of::<macho::section_64>();
                            let nsects = command.nsects as usize;
                            // `nsects` is untrusted; reject a section table that
                            // overflows or doesn't fit inside this command's cmdsize
                            // (`entry.len()`) before indexing `self.data`.
                            let table_end = nsects
                                .checked_mul(sect_sz)
                                .and_then(|s| s.checked_add(size_of::<macho::segment_command_64>()))
                                .ok_or(MachoError::InvalidObject)?;
                            if table_end > entry.len() {
                                return Err(MachoError::InvalidObject);
                            }
                            for i in 0..nsects {
                                let sect_off = sections_base + i * sect_sz;
                                let sect: macho::section_64 =
                                    read_struct(&self.data[sect_off..][..sect_sz]);
                                if sect.sect_name() == b"__bun" {
                                    found_bun = true;
                                    original_fileoff = sect.offset as u64;
                                    let original_vmaddr = sect.addr;
                                    original_data_end = command
                                        .fileoff
                                        .checked_add(command.filesize)
                                        .ok_or(MachoError::OffsetOverflow)?;
                                    original_segsize = command.filesize;
                                    // The template may be a compiled executable with a larger payload. What lies behind
                                    // the segment only ever moves forward, so the segment keeps its size.
                                    aligned_size = aligned_size.max(original_segsize);
                                    self.segment = command;
                                    self.section = sect;

                                    // Update segment with proper sizes and alignment
                                    let own_size = native.map_or(aligned_size, |_| native_at);
                                    self.segment.vmsize = align_vmsize(own_size, blob_alignment);
                                    self.segment.filesize = own_size;
                                    let protection = if has_code {
                                        macho::PROT::READ | macho::PROT::EXECUTE
                                    } else {
                                        macho::PROT::READ | macho::PROT::WRITE
                                    };
                                    self.segment.maxprot = protection;
                                    self.segment.initprot = protection;

                                    self.section = macho::section_64 {
                                        sectname: SECTNAME,
                                        segname: SEGNAME_BUN,
                                        addr: original_vmaddr,
                                        size: total_size,
                                        offset: u32::try_from(original_fileoff).expect("int cast"),
                                        align: (blob_alignment as f64).log2() as u32,
                                        reloff: 0,
                                        nreloc: 0,
                                        flags: macho::S_REGULAR
                                            | macho::S_ATTR_NO_DEAD_STRIP
                                            | if has_code {
                                                macho::S_ATTR_SOME_INSTRUCTIONS
                                            } else {
                                                0
                                            },
                                        reserved1: 0,
                                        reserved2: 0,
                                        reserved3: 0,
                                    };
                                    write_struct(
                                        &mut self.data[section_offset..sections_base],
                                        &self.segment,
                                    );
                                    write_struct(
                                        &mut self.data[sect_off..][..sect_sz],
                                        &self.section,
                                    );
                                }
                            }
                        }
                    } else if command.seg_name() == SEG_LINKEDIT {
                        linkedit_seg_idx = Some(entry.start);
                    } else if begins_native_segments(&command) {
                        native_commands_at = Some(entry.start);
                    }
                }
                macho::LC::CODE_SIGNATURE => {
                    code_sign_cmd_idx = Some(entry.start);
                }
                _ => {}
            }
        }

        if !found_bun || native.is_some() != native_commands_at.is_some() {
            return Err(MachoError::InvalidObject);
        }

        // Validate the template's __BUN segment lies inside the file before any
        // growth arithmetic: these offsets came from untrusted load commands.
        let prev_len = self.data.len();
        let original_bun_end = usize::try_from(original_fileoff)
            .ok()
            .and_then(|off| off.checked_add(usize::try_from(original_segsize).ok()?))
            .ok_or(MachoError::OffsetOverflow)?;
        let original_data_end =
            usize::try_from(original_data_end).map_err(|_| MachoError::OffsetOverflow)?;
        if original_bun_end > prev_len || original_data_end > original_bun_end {
            return Err(MachoError::OffsetOutOfRange);
        }

        // __BUN is grown to fit the bundle; shrinking is not implemented (the
        // offset-shift logic below only moves data forward), so `aligned_size`
        // is never less than the template's `filesize`.
        let size_diff: u64 = aligned_size
            .checked_sub(original_segsize)
            .ok_or(MachoError::InvalidObject)?;

        // We assume that the section is page-aligned, so we can calculate the number of new pages
        debug_assert!(size_diff.is_multiple_of(PAGE_SIZE));
        let num_of_new_pages = size_diff / PAGE_SIZE;

        // Pre-grow the backing buffer to fit: the `size_diff` bytes of new section
        // content and one SHA-256 hash per new page. `buildAndSign` may grow further
        // to write the complete signature, but reserving this up front avoids the
        // common reallocation.
        if let FileBytes::Vector(vector) = &mut self.data {
            vector.reserve(
                usize::try_from(size_diff + num_of_new_pages * HASH_SIZE as u64).expect("int cast"),
            );
        }

        let linkedit_seg_idx = match linkedit_seg_idx {
            Some(idx) => idx,
            None => return Err(MachoError::MissingLinkeditSegment),
        };

        let mut sig_size: usize = 0;

        let new_len = prev_len + usize::try_from(size_diff).expect("int cast");
        match &mut self.data {
            // SAFETY: we just reserved `size_diff` bytes; new_len <= capacity. The newly-exposed bytes
            // are written below before being read (memmove + memset cover the whole range).
            FileBytes::Vector(vector) => unsafe { vector.set_len(new_len) },
            FileBytes::Mapping(_) => self.data.resize(new_len),
        }

        // Binary is:
        // [header][...data before __BUN][__BUN][...data after __BUN]
        // We need to shift [...data after __BUN] forward by size_diff bytes.
        // SAFETY: source and destination overlap; ptr::copy (memmove) handles this.
        // `original_bun_end <= prev_len` and `original_data_end <= original_bun_end` were
        // checked above, so the source range stays within the previously-initialized bytes
        // and the destination range stays within the new length `prev_len + size_diff`.
        unsafe {
            let after_bun_dst = self
                .data
                .as_mut_ptr()
                .add(original_data_end + usize::try_from(size_diff).expect("int cast"));
            let prev_after_bun_src = self.data.as_ptr().add(original_bun_end);
            let prev_after_bun_len = prev_len - original_bun_end;
            core::ptr::copy(prev_after_bun_src, after_bun_dst, prev_after_bun_len);
        }

        // Now we copy the u64 size header (8 bytes for alignment)
        self.data[original_fileoff as usize..][..8]
            .copy_from_slice(&(data.len() as u64).to_le_bytes());

        // Now we copy the data itself
        self.data[original_fileoff as usize + 8..][..data.len()].copy_from_slice(data);

        // Lastly, we zero any of the padding that was added
        let padding_bytes =
            &mut self.data[original_fileoff as usize..][data.len() + 8..aligned_size as usize];
        padding_bytes.fill(0);

        let mut zeros_behind = 0;
        if let (Some(native), Some(commands_at)) = (native, native_commands_at) {
            let file = original_fileoff + native_at..original_fileoff + aligned_size;
            self.data[file.start as usize..][..native.bytes.len()].copy_from_slice(native.bytes);
            let commands = native_segment_commands(&native, self.segment.vmaddr + native_at, file)
                .map_err(|_| MachoError::ExecutableTooLarge)?;
            if commands_at + commands.len() != linkedit_seg_idx
                || self.section.addr != self.segment.vmaddr
            {
                return Err(MachoError::InvalidObject);
            }
            self.data[commands_at..linkedit_seg_idx].copy_from_slice(&commands);
            zeros_behind = (native_at + native.end).saturating_sub(aligned_size);
        }

        if let Some(idx) = code_sign_cmd_idx {
            let cs: macho::linkedit_data_command =
                read_struct(&self.data[idx..][..size_of::<macho::linkedit_data_command>()]);
            sig_size = cs.datasize as usize;
        }

        if size_diff + zeros_behind != 0 {
            // We move the offsets of the LINKEDIT segment ahead by `size_diff`
            let seg_sz = size_of::<macho::segment_command_64>();
            let mut v: macho::segment_command_64 =
                read_struct(&self.data[linkedit_seg_idx..][..seg_sz]);
            v.fileoff += size_diff;
            v.vmaddr += size_diff + zeros_behind;
            write_struct(&mut self.data[linkedit_seg_idx..][..seg_sz], &v);
        }

        if let Some(idx) = code_sign_cmd_idx {
            if should_sign {
                // `buildAndSign` replaces the template's signature with one built by
                // `MachoSigner`, whose size depends only on the (possibly-shifted)
                // `cs.dataoff` — not on the template signature's shape. Resize
                // __LINKEDIT and `LC_CODE_SIGNATURE.datasize` to that exact size.
                //
                // This must run even when `size_diff == 0` (bundle fits in the
                // template's existing __BUN slot): the template may have been signed
                // with a different page size / identifier / blob set, so its
                // `cs.datasize` can be smaller than what `sign()` will produce, which
                // the trailing truncation in `sign()` then chops (issue #29120).
                let cs_sz = size_of::<macho::linkedit_data_command>();
                let seg_sz = size_of::<macho::segment_command_64>();

                let mut cs: macho::linkedit_data_command = read_struct(&self.data[idx..][..cs_sz]);
                let new_sig_dataoff: u64 = cs.dataoff as u64 + size_diff;
                let new_sig_size = MachoSigner::compute_signature_size(new_sig_dataoff);

                let mut seg: macho::segment_command_64 =
                    read_struct(&self.data[linkedit_seg_idx..][..seg_sz]);

                // The template signature is the tail of __LINKEDIT; swap its footprint.
                // vmsize must be page-aligned and >= filesize, so derive it from the
                // freshly-computed filesize rather than the pre-update vmsize (otherwise
                // an old vmsize that was already page-aligned to a wider page can leave
                // the segment one page larger than necessary).
                seg.filesize = seg.filesize - sig_size as u64 + new_sig_size as u64;
                seg.vmsize = align_size(seg.filesize, PAGE_SIZE);
                write_struct(&mut self.data[linkedit_seg_idx..][..seg_sz], &seg);

                // Stamp datasize directly so the `size_diff == 0` path — which skips
                // `updateLoadCommandOffsets` below — still records the new size.
                cs.datasize = u32::try_from(new_sig_size).expect("int cast");
                write_struct(&mut self.data[idx..][..cs_sz], &cs);
                sig_size = new_sig_size;
            }
        }

        if size_diff != 0 {
            let seg: macho::segment_command_64 = read_struct(
                &self.data[linkedit_seg_idx..][..size_of::<macho::segment_command_64>()],
            );
            let (le_fileoff, le_filesize) = (seg.fileoff, seg.filesize);
            self.update_load_command_offsets(
                original_fileoff,
                size_diff,
                le_fileoff,
                le_filesize,
                sig_size,
            )?;
        }

        self.validate_segments()?;
        if let Some(code) = code {
            self.split_payload(&code)?;
        }
        Ok(())
    }

    fn split_payload(&mut self, code: &core::ops::Range<u64>) -> Result<(), MachoError> {
        let pages = crate::pages_of_code(code, self.section.size, CUT_ALIGNMENT);
        // A payload begins with data: its length.
        if pages.start == 0 || pages.is_empty() {
            return Ok(());
        }
        let linkedit_end = self
            .iterator()
            .filter(|entry| entry.cmd() == macho::LC::SEGMENT_64)
            .filter_map(|entry| entry.cast::<macho::segment_command_64>())
            .filter(|segment| segment.seg_name() == SEG_LINKEDIT)
            .map(|segment| segment.fileoff + segment.filesize)
            .last();
        // Until the file is signed it can have more or fewer bytes of a signature than `__LINKEDIT`. One that is not
        // signed can have more bytes, which no segment holds.
        if let Some(end) = linkedit_end {
            let end = usize::try_from(end).expect("int cast");
            if self.should_sign() || end < self.data.len() {
                self.data.resize(end);
            }
        }
        let signature = self.use_of_old_signature();
        match crate::macho_ranges::split_payload(&mut self.data, pages, signature) {
            // The load commands have no room for more segments, so the one segment stays executable.
            Err(ImageError::HeaderRoomExhausted) => return Ok(()),
            result => result?,
        }
        self.header = read_macho_header(&self.data)?;
        self.validate_segments()
    }

    fn use_of_old_signature(&self) -> OldSignature {
        match self.should_sign() {
            true => OldSignature::Replaced,
            false => OldSignature::Kept,
        }
    }

    // Helper function to update load command offsets when resizing an existing section
    fn update_load_command_offsets(
        &mut self,
        previous_fileoff: u64,
        size_diff: u64,
        new_linkedit_fileoff: u64,
        new_linkedit_filesize: u64,
        sig_size: usize,
    ) -> Result<(), MachoError> {
        // Validate inputs
        if new_linkedit_fileoff < previous_fileoff {
            return Err(MachoError::InvalidLinkeditOffset);
        }

        const PAGE_SIZE: u64 = 1 << 12;

        // Ensure all offsets are page-aligned
        let aligned_previous = align_size(previous_fileoff, PAGE_SIZE);
        let aligned_linkedit = align_size(new_linkedit_fileoff, PAGE_SIZE);

        // Create shifter with validated parameters
        let shifter = Shifter {
            start: aligned_previous,
            amount: size_diff,
            linkedit_fileoff: aligned_linkedit,
            linkedit_filesize: new_linkedit_filesize,
        };

        for entry in self.command_ranges() {
            // `cmdsize` is untrusted: `edit_command` rejects a command too small for its struct.
            let command = &mut self.data[entry];
            let cmd: macho::load_command = read_struct(command);

            match command_kind(cmd.cmd) {
                CommandKind::SymbolTable => {
                    edit_command(command, |symtab: &mut macho::symtab_command| {
                        shift_fields!(shifter, symtab, symoff, stroff);
                        Ok(())
                    })?
                }
                CommandKind::DynamicSymbolTable => {
                    edit_command(command, |dysymtab: &mut macho::dysymtab_command| {
                        shift_fields!(
                            shifter,
                            dysymtab,
                            tocoff,
                            modtaboff,
                            extrefsymoff,
                            indirectsymoff,
                            extreloff,
                            locreloff
                        );
                        Ok(())
                    })?
                }
                CommandKind::LinkeditData => {
                    edit_command(
                        command,
                        |linkedit_cmd: &mut macho::linkedit_data_command| {
                            shift_fields!(shifter, linkedit_cmd, dataoff);

                            // Special handling for code signature
                            if cmd.cmd == macho::LC::CODE_SIGNATURE {
                                // Update the size of the code signature to the newer signature size
                                linkedit_cmd.datasize = u32::try_from(sig_size).expect("int cast");
                            }
                            Ok(())
                        },
                    )?
                }
                CommandKind::DyldInfo => {
                    edit_command(command, |dyld_info: &mut macho::dyld_info_command| {
                        shift_fields!(
                            shifter,
                            dyld_info,
                            rebase_off,
                            bind_off,
                            weak_bind_off,
                            lazy_bind_off,
                            export_off
                        );
                        Ok(())
                    })?
                }
                CommandKind::Segment | CommandKind::NoFileOffsets => {}
                CommandKind::Unknown => return Err(MachoError::UnknownLoadCommand(cmd.cmd)),
            }
        }
        Ok(())
    }

    pub(crate) fn iterator(&self) -> macho::LoadCommandIterator<'_> {
        macho::LoadCommandIterator::new(
            self.header.ncmds,
            &self.data[size_of::<macho::mach_header_64>()..][..self.header.sizeofcmds as usize],
        )
    }

    /// Where each load command is in `self.data`. Borrows nothing, so the caller can edit them.
    fn command_ranges(&self) -> Vec<core::ops::Range<usize>> {
        self.iterator()
            .map(|command| {
                let start = size_of::<macho::mach_header_64>() + command.offset;
                start..start + command.data.len()
            })
            .collect()
    }

    pub(crate) fn build(&self, writer: &mut impl std::io::Write) -> crate::Result<()> {
        writer.write_all(&self.data)?;
        Ok(())
    }

    /// What `write_sections` and `add_symbols` leave as the template has it.
    fn bytes_of_template(&self) -> core::ops::Range<usize> {
        size_of::<macho::mach_header_64>() + self.header.sizeofcmds as usize
            ..self.section.offset as usize
    }

    fn validate_segments(&self) -> Result<(), MachoError> {
        let mut prev_end: u64 = 0;

        for entry in self.iterator() {
            let cmd = entry.hdr;
            if cmd.cmd == macho::LC::SEGMENT_64 {
                let seg = entry
                    .cast::<macho::segment_command_64>()
                    .ok_or(MachoError::InvalidObject)?;
                if seg.fileoff < prev_end {
                    return Err(MachoError::OverlappingSegments);
                }
                prev_end = seg.fileoff + seg.filesize;
            }
        }
        Ok(())
    }

    fn should_sign(&self) -> bool {
        feature_flag::BUN_NO_CODESIGN_MACHO_BINARY.get() != Some(true)
            && (self.header.cputype == macho::CPU_TYPE_ARM64 || self.has_blank_signature())
    }

    fn has_blank_signature(&self) -> bool {
        self.iterator()
            .filter(|command| command.cmd() == macho::LC::CODE_SIGNATURE)
            .filter_map(|command| command.cast::<macho::linkedit_data_command>())
            .last()
            .and_then(|signature| self.data.get(signature.dataoff as usize..))
            .is_some_and(|signature| signature.starts_with(&[0; size_of::<u32>()]))
    }

    // Returns the byte count written; callers writing over an existing file must truncate to it.
    pub fn build_and_sign(&mut self, writer: &mut impl std::io::Write) -> crate::Result<usize> {
        if self.should_sign() {
            let mut signer = MachoSigner::init(core::mem::take(&mut self.data))?;
            signer.sign(None)?;
            writer.write_all(&signer.data)?;
            Ok(signer.data.len())
        } else {
            self.build(writer)?;
            Ok(self.data.len())
        }
    }

    /// As `build_and_sign`, at the start of `file`. `holds_template`: the file holds the bytes that `self` was made over.
    /// A mapping is let go of as it is written, so the process never has the whole file in memory.
    pub fn build_and_sign_into(
        &mut self,
        file: &bun_sys::File,
        holds_template: bool,
    ) -> crate::Result<usize> {
        let held = match holds_template {
            true => self.bytes_of_template(),
            false => 0..0,
        };
        let output = FileOutput::new(file, held);
        let data = if self.should_sign() {
            let mut signer = MachoSigner::init(core::mem::take(&mut self.data))?;
            let signed = signer.sign(Some(&output))?;
            output.write(&signer.data[signed..], signed);
            signer.data
        } else {
            let mut data = core::mem::take(&mut self.data);
            let (bytes, _) = data.split_read_once(data.len());
            for_each_run_in_parallel(bytes, &mut [], |run, _| {
                for block in run.blocks(FileOutput::BLOCK_SIZE) {
                    output.write(&block, block.offset());
                }
            });
            data
        };
        output.finish()?;
        Ok(data.len())
    }
}

/// Where the bytes of a file go as soon as nothing needs them any more.
struct FileOutput<'a> {
    file: &'a bun_sys::File,
    /// The offsets at which the file holds the right bytes already.
    held: core::ops::Range<usize>,
    error: bun_core::Mutex<Option<bun_sys::Error>>,
}

impl<'a> FileOutput<'a> {
    const BLOCK_SIZE: usize = if cfg!(test) { 1 << 14 } else { 1 << 20 };

    fn new(file: &'a bun_sys::File, held: core::ops::Range<usize>) -> Self {
        FileOutput {
            file,
            held,
            error: bun_core::Mutex::new(None),
        }
    }

    fn write(&self, bytes: &[u8], offset: usize) {
        let is_held = self.held.start <= offset && offset + bytes.len() <= self.held.end;
        if !is_held && let Err(error) = self.file.pwrite_all(bytes, offset as i64) {
            self.error.lock().get_or_insert(error);
        }
    }

    fn finish(self) -> crate::Result<()> {
        match self.error.lock().take() {
            Some(error) => Err(std::io::Error::from_raw_os_error(error.errno as i32).into()),
            None => Ok(()),
        }
    }
}

/// Calls `work` with runs of whole pages of `bytes`, and with the room for their hashes where there is any.
fn for_each_run_in_parallel(
    bytes: ReadOnce<'_>,
    hashes: &mut [u8],
    work: impl Fn(ReadOnce<'_>, &mut [u8]) + Sync,
) {
    let (runs, pages_per_run) = split_into_runs(bytes);
    if hashes.is_empty() {
        return bun_core::for_each_in_parallel(runs, |run| work(run, &mut []));
    }
    let runs = runs.zip(hashes.chunks_mut(pages_per_run * MachoSigner::SIGNATURE_HASH_SIZE));
    bun_core::for_each_in_parallel(runs, |(run, hashes)| work(run, hashes));
}

/// `bytes` in runs of whole pages, about one for each thread, and the number of pages in every run but the last.
fn split_into_runs(bytes: ReadOnce<'_>) -> (Blocks<'_>, usize) {
    const PAGE_SIZE: usize = MachoSigner::SIGNATURE_PAGE_SIZE;
    let pages_per_run = bytes
        .len()
        .div_ceil(PAGE_SIZE)
        .div_ceil(usize::from(bun_core::get_thread_count()).clamp(1, 16))
        .max(1024);
    (bytes.blocks(pages_per_run * PAGE_SIZE), pages_per_run)
}

struct Shifter {
    start: u64,
    amount: u64,
    linkedit_fileoff: u64,
    linkedit_filesize: u64,
}

impl Shifter {
    fn do_(value: u64, amount: u64, range_min: u64, range_max: u64) -> Result<u32, MachoError> {
        if value == 0 {
            return Ok(0);
        }
        if value < range_min {
            return Err(MachoError::OffsetOutOfRange);
        }
        if value > range_max {
            return Err(MachoError::OffsetOutOfRange);
        }

        // The shifted offset goes back into a u32 load command field.
        value
            .checked_add(amount)
            .and_then(|shifted| u32::try_from(shifted).ok())
            .ok_or(MachoError::ExecutableTooLarge)
    }

    #[inline]
    fn shift_one(&self, field: &mut u32) -> Result<(), MachoError> {
        *field = Self::do_(
            *field as u64,
            self.amount,
            self.start,
            self.linkedit_fileoff.saturating_add(self.linkedit_filesize),
        )?;
        Ok(())
    }
}

pub(crate) struct MachoSigner {
    data: FileBytes,
    sig_off: usize,
    linkedit_seg: macho::segment_command_64,
    text_seg: macho::segment_command_64,
}

impl MachoSigner {
    fn init(data: FileBytes) -> Result<Box<MachoSigner>, MachoError> {
        let obj: &[u8] = &data;
        let header_size = size_of::<macho::mach_header_64>();
        let header = read_macho_header(obj)?;

        let mut sig_off: usize = 0;
        let mut sig_sz: usize = 0;
        let mut cs_cmd_off: usize = 0;
        let mut linkedit_off: usize = 0;

        let mut text_seg: macho::segment_command_64 = bun_core::ffi::zeroed();
        let mut linkedit_seg: macho::segment_command_64 = bun_core::ffi::zeroed();

        let commands = &obj[header_size..][..header.sizeofcmds as usize];

        // First pass: find segments to establish bounds
        for cmd in macho::LoadCommandIterator::new(header.ncmds, commands) {
            if cmd.cmd() == macho::LC::SEGMENT_64 {
                let seg = cmd
                    .cast::<macho::segment_command_64>()
                    .ok_or(MachoError::InvalidObject)?;

                // Store segment info
                if seg.seg_name() == SEG_LINKEDIT {
                    linkedit_seg = seg;
                    linkedit_off = header_size + cmd.offset;

                    // Validate linkedit is after text
                    if linkedit_seg.fileoff < text_seg.fileoff + text_seg.filesize {
                        return Err(MachoError::InvalidLinkeditOffset);
                    }
                } else if seg.seg_name() == b"__TEXT" {
                    text_seg = seg;
                }
            }
        }

        // Second pass: find code signature
        for cmd in macho::LoadCommandIterator::new(header.ncmds, commands) {
            match cmd.cmd() {
                macho::LC::CODE_SIGNATURE => {
                    let cs = cmd
                        .cast::<macho::linkedit_data_command>()
                        .ok_or(MachoError::InvalidObject)?;
                    sig_off = cs.dataoff as usize;
                    sig_sz = cs.datasize as usize;
                    cs_cmd_off = header_size + cmd.offset;
                }
                _ => {}
            }
        }

        if linkedit_off == 0 || sig_off == 0 {
            return Err(MachoError::MissingRequiredSegment);
        }

        let _ = (sig_sz, cs_cmd_off);
        Ok(Box::new(MachoSigner {
            data,
            sig_off,
            linkedit_seg,
            text_seg,
        }))
    }

    const IDENTIFIER: &'static [u8] = b"a.out\x00";
    const SIGNATURE_PAGE_SIZE: usize = 1 << 12;
    const SIGNATURE_HASH_SIZE: usize = 32; // SHA256 = 32 bytes

    /// Compute the exact number of bytes that `sign()` will write at `sig_off`
    /// (the `SuperBlob` + `BlobIndex` + `CodeDirectory` + identifier + page
    /// hashes). `writeSection` uses this to size `linkedit_seg.filesize` and
    /// the `LC_CODE_SIGNATURE.datasize` so the signer's output fits exactly
    /// inside __LINKEDIT.
    pub(crate) fn compute_signature_size(sig_off: u64) -> usize {
        let total_pages: usize =
            usize::try_from(sig_off.div_ceil(Self::SIGNATURE_PAGE_SIZE as u64)).unwrap();
        let super_blob_header_size = size_of::<SuperBlob>();
        let blob_index_size = size_of::<BlobIndex>();
        let code_dir_header_size = size_of::<CodeDirectory>();
        let hash_offset = code_dir_header_size + Self::IDENTIFIER.len();
        let hashes_size = total_pages * Self::SIGNATURE_HASH_SIZE;
        let code_dir_length = hash_offset + hashes_size;
        super_blob_header_size + blob_index_size + code_dir_length
    }

    /// Leaves the signed file in `self.data`. `output` gets what the signature covers, block by block as it is hashed,
    /// and a mapping no longer has what `output` got. Returns where the signature starts.
    fn sign(&mut self, output: Option<&FileOutput<'_>>) -> crate::Result<usize> {
        const PAGE_SIZE: usize = MachoSigner::SIGNATURE_PAGE_SIZE;
        const HASH_SIZE: usize = MachoSigner::SIGNATURE_HASH_SIZE;

        // Calculate total binary pages before signature
        let total_pages = self.sig_off.div_ceil(PAGE_SIZE);
        let aligned_sig_off = total_pages * PAGE_SIZE;

        // Calculate base signature structure sizes
        let id = Self::IDENTIFIER;
        let super_blob_header_size = size_of::<SuperBlob>();
        let blob_index_size = size_of::<BlobIndex>();
        let code_dir_header_size = size_of::<CodeDirectory>();
        let id_offset = code_dir_header_size;
        let hash_offset = id_offset + id.len();

        // Calculate hash sizes
        let hashes_size = total_pages * HASH_SIZE;
        let code_dir_length = hash_offset + hashes_size;

        // Calculate total signature size
        let sig_structure_size = super_blob_header_size + blob_index_size + code_dir_length;
        debug_assert!(sig_structure_size == Self::compute_signature_size(self.sig_off as u64));
        let total_sig_size = align_size(sig_structure_size as u64, PAGE_SIZE as u64) as usize;

        // Setup SuperBlob
        let super_blob = SuperBlob {
            magic: CSMAGIC_EMBEDDED_SIGNATURE.swap_bytes(),
            length: (sig_structure_size as u32).swap_bytes(),
            count: 1u32.swap_bytes(),
        };

        // Setup BlobIndex
        let blob_index = BlobIndex {
            type_: CSSLOT_CODEDIRECTORY.swap_bytes(),
            offset: ((super_blob_header_size + blob_index_size) as u32).swap_bytes(),
        };

        // Setup CodeDirectory
        let mut code_dir: CodeDirectory = bun_core::ffi::zeroed();
        code_dir.magic = CSMAGIC_CODEDIRECTORY.swap_bytes();
        code_dir.length = (code_dir_length as u32).swap_bytes();
        code_dir.version = 0x20400u32.swap_bytes();
        code_dir.flags = 0x20002u32.swap_bytes();
        code_dir.hash_offset = (hash_offset as u32).swap_bytes();
        code_dir.ident_offset = (id_offset as u32).swap_bytes();
        code_dir.n_special_slots = 0;
        code_dir.n_code_slots = (total_pages as u32).swap_bytes();
        code_dir.code_limit = (self.sig_off as u32).swap_bytes();
        code_dir.hash_size = HASH_SIZE as u8;
        code_dir.hash_type = SEC_CODE_SIGNATURE_HASH_SHA256;
        code_dir.page_size = 12; // log2(4096)

        // Get text segment info
        let text_base = align_size(self.text_seg.fileoff, PAGE_SIZE as u64);
        let text_limit = align_size(self.text_seg.filesize, PAGE_SIZE as u64);
        code_dir.exec_seg_base = text_base.swap_bytes();
        code_dir.exec_seg_limit = text_limit.swap_bytes();
        code_dir.exec_seg_flags = CS_EXECSEG_MAIN_BINARY.swap_bytes();

        // Nothing of the template's signature stays behind the new one.
        self.data.resize(self.sig_off);
        self.data.resize(aligned_sig_off + total_sig_size);
        self.data.resize(self.sig_off);

        // Write signature components — SuperBlob / BlobIndex / CodeDirectory are
        // `NoUninit` (#[repr(C)] POD, no padding); byte-serialized verbatim into
        // the Mach-O signature.
        self.data.extend_from_slice(bun_core::bytes_of(&super_blob));
        self.data.extend_from_slice(bun_core::bytes_of(&blob_index));
        self.data.extend_from_slice(bun_core::bytes_of(&code_dir));
        self.data.extend_from_slice(id);

        // Hash and write pages
        let hashes_start = self.data.len();
        self.data.resize(hashes_start + hashes_size);
        let (hashed, signature) = match output {
            Some(_) => self.data.split_read_once(self.sig_off),
            None => {
                let (hashed, signature) = self.data.split_at_mut(self.sig_off);
                (ReadOnce::kept(hashed), signature)
            }
        };
        let hashes = &mut signature[hashes_start - self.sig_off..];
        for_each_run_in_parallel(hashed, hashes, |pages, hashes| {
            const HASHES_OF_BLOCK: usize = FileOutput::BLOCK_SIZE / PAGE_SIZE * HASH_SIZE;
            let blocks = pages.blocks(FileOutput::BLOCK_SIZE);
            for (block, hashes) in blocks.zip(hashes.chunks_mut(HASHES_OF_BLOCK)) {
                // The last partial page is hashed unpadded, as codesign does.
                for (page, hash) in block
                    .chunks(PAGE_SIZE)
                    .zip(hashes.as_chunks_mut::<HASH_SIZE>().0)
                {
                    bun_sha_hmac::sha::SHA256::hash(page, hash);
                }
                if let Some(output) = output {
                    output.write(&block, block.offset());
                }
            }
        });

        // Finally, ensure that the length of data we write matches the total data expected
        let final_len = self
            .linkedit_seg
            .fileoff
            .checked_add(self.linkedit_seg.filesize)
            .and_then(|len| usize::try_from(len).ok())
            .ok_or(MachoError::OffsetOverflow)?;
        if final_len > aligned_sig_off + total_sig_size {
            return Err(MachoError::OffsetOutOfRange.into());
        }
        self.data.resize(final_len);
        Ok(self.sig_off)
    }
}

fn align_vmsize(size: u64, page_size: u64) -> u64 {
    align_size(if size > 0x4000 { size } else { 0x4000 }, page_size)
}

pub(crate) const SEG_LINKEDIT: &[u8] = b"__LINKEDIT";

const CSMAGIC_CODEDIRECTORY: u32 = 0xfade0c02;
const CSMAGIC_EMBEDDED_SIGNATURE: u32 = 0xfade0cc0;
const CSSLOT_CODEDIRECTORY: u32 = 0;
const SEC_CODE_SIGNATURE_HASH_SHA256: u8 = 2;
const CS_EXECSEG_MAIN_BINARY: u64 = 0x1;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image::Architecture;
    use crate::macho_ranges::tests::toy_macho;

    const ARCHITECTURES: [Architecture; 2] = [Architecture::X86_64, Architecture::Aarch64];
    const UNKNOWN_COMMAND: u32 = 0x7f;
    const TOY_PAYLOAD_SEGMENT_SIZE: usize = 0x4000;

    fn retype_uuid_command(template: &mut [u8], cmd: u32) {
        let header_size = size_of::<macho::mach_header_64>();
        let header = read_macho_header(template).unwrap();
        let commands = &template[header_size..][..header.sizeofcmds as usize];
        let mut iterator = macho::LoadCommandIterator::new(header.ncmds, commands);
        let mut uuid_offset = None;
        while let Some(command) = iterator.next() {
            if command.cmd() == macho::LC::UUID {
                uuid_offset = Some(header_size + command.offset);
            }
        }
        template[uuid_offset.unwrap()..][..size_of::<u32>()].copy_from_slice(&cmd.to_le_bytes());
    }

    fn write_payload(template: &[u8], payload_size: usize) -> Result<(), MachoError> {
        let payload = vec![7; payload_size];
        MachoFile::init(template, payload.len())?.write_section(&payload, None)
    }

    #[test]
    fn growing_payload_rejects_unknown_command() {
        for architecture in ARCHITECTURES {
            let mut template = toy_macho(architecture);
            assert_eq!(write_payload(&template, TOY_PAYLOAD_SEGMENT_SIZE), Ok(()));
            retype_uuid_command(&mut template, UNKNOWN_COMMAND);
            assert_eq!(
                write_payload(&template, TOY_PAYLOAD_SEGMENT_SIZE),
                Err(MachoError::UnknownLoadCommand(UNKNOWN_COMMAND))
            );
        }
    }

    #[test]
    fn fitting_payload_accepts_unknown_command() {
        let payload_size = TOY_PAYLOAD_SEGMENT_SIZE - size_of::<u64>();
        for architecture in ARCHITECTURES {
            let mut template = toy_macho(architecture);
            retype_uuid_command(&mut template, UNKNOWN_COMMAND);
            assert_eq!(write_payload(&template, payload_size), Ok(()));
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn bytes_that_outgrow_their_mapping_stay_whole_while_they_are_signed() {
        use crate::mapped_file::MappedFile;
        use crate::mapped_file::tests::TemporaryFile;

        let template = toy_macho(Architecture::Aarch64);
        let payload = vec![7; 0x20000];
        let mut in_memory = MachoFile::init(&template, payload.len()).unwrap();
        in_memory.write_section(&payload, None).unwrap();
        let unsigned_size = in_memory.data.len();
        let mut expected = Vec::new();
        in_memory.build_and_sign(&mut expected).unwrap();

        let template_file = TemporaryFile::create("outgrown-template", &template);
        let room = |size: usize| unsigned_size - size.next_multiple_of(MappedFile::page_size());
        let mapped = MappedFile::open_with_room(&template_file.0, room).unwrap();
        let mut file = MachoFile::over(FileBytes::Mapping(mapped)).unwrap();
        file.write_section(&payload, None).unwrap();
        assert!(file.data.is_mapping());

        let written = TemporaryFile::create("outgrown-output", &[]);
        let flags = bun_sys::O::RDWR | bun_sys::O::CLOEXEC;
        let output_file = bun_sys::File::open(&written.0, flags, 0).unwrap();
        let output = FileOutput::new(&output_file, 0..0);
        let mut signer = MachoSigner::init(core::mem::take(&mut file.data)).unwrap();
        let signed = signer.sign(Some(&output)).unwrap();
        output.finish().unwrap();
        assert!(!signer.data.is_mapping());
        assert!(*signer.data == *expected);
        assert!(written.read() == expected[..signed]);
    }
}
