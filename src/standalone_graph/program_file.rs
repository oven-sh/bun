//! A compiled program in a file of its own, which a Bun that holds no program runs: the graph, then a [`Trailer`].

use bun_core::{Global, ZStr};
use bun_exe_format::build_id;
use bun_options_types::compile_target::CompileTarget;
use bun_resolver::compiled_program::ProgramFileStart;
use bun_sys::{Fd, File, Maybe, O};

use crate::StandaloneModuleGraph::{CompileError, ExecutableDetails, write_in_place_of_executable};

/// The graph begins behind it, at the head of a page of any machine.
const ROOM_OF_LAUNCHER: usize = 64 * 1024;

const MAGIC: [u8; 16] = *b"\n- Bun program -";
const ROOM_OF_NAME: usize = 79;

/// This version, for the platform of `target`.
pub fn name_of_bun(target: &CompileTarget) -> String {
    let version = Global::package_json_version_with_revision;
    format!("Bun v{version} ({})", target.platform_display())
}

/// The end of the file. Every version of Bun reads it before the graph, whose layout only the Bun that wrote it knows, so this one never changes.
#[repr(C)]
#[derive(Copy, Clone)]
pub struct Trailer {
    pub build_id: [u8; build_id::SIZE],
    /// `find_process_identity()` of the Bun that runs the file.
    pub identity_of_bun: [u8; 16],
    /// `name_of_bun()` of that Bun, then zeros.
    name_of_bun: [u8; ROOM_OF_NAME],
    start: u8,
    magic: [u8; 16],
}
bun_core::impl_pod!(Trailer);
const _: () = assert!(size_of::<Trailer>() == 128);
const _: () = assert!(
    Global::package_json_version_with_revision.len() + "Bun v (Linux arm64 musl)".len()
        <= ROOM_OF_NAME
);

impl Trailer {
    /// `None`: another kind of file, or one that has lost its end.
    pub fn read(file: &File) -> Maybe<Option<Trailer>> {
        let mut bytes = [0u8; size_of::<Trailer>()];
        let place = file.get_end_pos()?.saturating_sub(bytes.len());
        file.pread_all(&mut bytes, place as u64)?;
        let trailer = bun_core::read_prefix::<Trailer>(&bytes);
        Ok(trailer.filter(|trailer| trailer.magic == MAGIC))
    }

    /// Only what is safe to print: any file can end with `MAGIC`.
    pub fn name_of_bun(&self) -> &[u8] {
        let is_printable = |byte: &&u8| matches!(byte, b' '..=b'~');
        &self.name_of_bun[..self.name_of_bun.iter().take_while(is_printable).count()]
    }

    pub fn start(&self) -> Option<ProgramFileStart> {
        [ProgramFileStart::ByFlag, ProgramFileStart::ByLauncher]
            .into_iter()
            .find(|start| *start as u8 == self.start)
    }
}

pub fn offset_of_graph(start: ProgramFileStart) -> usize {
    match start {
        ProgramFileStart::ByFlag => 0,
        ProgramFileStart::ByLauncher => ROOM_OF_LAUNCHER,
    }
}

pub fn is_program_file(path: &ZStr) -> bool {
    File::open(path, O::RDONLY | O::CLOEXEC | O::NONBLOCK, 0)
        .and_then(|file| Trailer::read(&file))
        .is_ok_and(|trailer| trailer.is_some())
}

pub struct ProgramFileRequest<'a> {
    pub root_dir: Fd,
    pub outfile: &'a [u8],
    pub target: &'a CompileTarget,
    pub identity_of_bun: [u8; 16],
    /// The shell script of `ProgramFileStart::ByLauncher`.
    pub launcher: Option<Vec<u8>>,
}

/// `graph`: what `with_graph_slices` hands over.
pub fn write(
    request: ProgramFileRequest<'_>,
    graph: &[&[u8]],
) -> Result<ExecutableDetails, CompileError> {
    let (start, mode) = match request.launcher {
        Some(_) => (ProgramFileStart::ByLauncher, 0o755),
        None => (ProgramFileStart::ByFlag, 0o644),
    };
    let mut head = request.launcher.unwrap_or_default();
    head.resize(offset_of_graph(start), b'\n');
    let mut trailer = Trailer {
        build_id: build_id::compute_of_parts(graph),
        identity_of_bun: request.identity_of_bun,
        name_of_bun: [0; ROOM_OF_NAME],
        start: start as u8,
        magic: MAGIC,
    };
    let name = name_of_bun(request.target);
    trailer.name_of_bun[..name.len()].copy_from_slice(name.as_bytes());
    let parts = [&[&head[..]], graph, &[bun_core::bytes_of(&trailer)]].concat();
    write_in_place_of_executable(request.root_dir, request.outfile, &parts, mode)?;
    Ok(ExecutableDetails {
        size: parts.iter().map(|part| part.len() as u64).sum(),
        build_id: Some(trailer.build_id),
        ..Default::default()
    })
}
