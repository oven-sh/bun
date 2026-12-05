//! The C files of a program. The executable loads their code like its own, and the graph holds what stands for them.

use bun_bundler::options::OutputFile;
use bun_exe_format::image::{Architecture, ExecutableFormat};
use bun_exe_format::native_code::{NativeCode, offset_behind_payload, page_size};

use crate::executable_file::ImageSymbols;

#[derive(Default)]
pub(crate) struct NativePrograms<'a>(Vec<&'a [u8]>);

pub(crate) struct Placed {
    bytes: Vec<u8>,
    code: u32,
    data: u32,
    end: u32,
    pub(crate) alignment: u32,
    pub(crate) functions: core::ops::Range<u32>,
    /// The place, the size and where the name begins.
    symbols: Vec<[u32; 3]>,
    names: Vec<u8>,
}

/// Where the executable has loaded the native code that lies behind its payload.
pub(crate) fn address_behind(payload: *mut u8, length: usize) -> *mut u8 {
    let format = if cfg!(windows) {
        ExecutableFormat::Pe
    } else if cfg!(target_os = "macos") {
        ExecutableFormat::MachO
    } else {
        ExecutableFormat::Elf
    };
    let architecture = match cfg!(target_arch = "aarch64") {
        true => Architecture::Aarch64,
        false => Architecture::X86_64,
    };
    let offset = offset_behind_payload(length as u64, page_size(format, architecture));
    payload.wrapping_add(offset as usize - size_of::<u64>())
}

impl<'a> NativePrograms<'a> {
    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub(crate) fn len(&self) -> usize {
        self.0.len()
    }

    pub(crate) fn slices(&self) -> &[&'a [u8]] {
        &self.0
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
impl<'a> NativePrograms<'a> {
    /// Returns what stands for the file, if it is one of them.
    pub(crate) fn take(&mut self, file: &'a OutputFile) -> Option<Vec<u8>> {
        let bytes = Some(file.value.as_slice()).filter(|_| file.loader == bun_ast::Loader::C)?;
        let stand_in = bun_cc::relocatable::stand_in_for(bytes, self.0.len() as u32)?;
        self.0.push(bytes);
        Some(stand_in)
    }

    pub(crate) fn place(
        &self,
        address: u64,
        page: u64,
        functions_ahead: &[u8],
    ) -> Result<Placed, String> {
        let placement = bun_cc::segments::Placement {
            address,
            page: page as u32,
            functions_ahead,
        };
        let placed = bun_cc::segments::place(&self.0, &placement).map_err(|it| it.message)?;
        let (layout, mut names) = (placed.layout, Vec::new());
        let symbols = placed.symbols.iter().map(|it| {
            let name = names.len() as u32;
            names.extend_from_slice(it.name);
            names.push(0);
            [it.at, it.size, name]
        });
        Ok(Placed {
            symbols: symbols.collect(),
            names,
            bytes: placed.bytes,
            code: layout.code,
            data: layout.data,
            end: layout.end,
            alignment: layout.alignment,
            functions: layout.functions[0]..layout.functions[1],
        })
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
impl<'a> NativePrograms<'a> {
    pub(crate) fn take(&mut self, _: &'a OutputFile) -> Option<Vec<u8>> {
        None
    }

    pub(crate) fn place(&self, _: u64, _: u64, _: &[u8]) -> Result<Placed, String> {
        unreachable!("there are none")
    }
}

impl Placed {
    pub(crate) fn parts(&self) -> NativeCode<'_> {
        NativeCode {
            bytes: &self.bytes,
            code: self.code.into(),
            data: self.data.into(),
            end: self.end.into(),
        }
    }

    /// A table whose code counts from the start of the payload, with the symbols of the image in it as well.
    pub(crate) fn symbol_table(
        &self,
        of_image: Option<ImageSymbols<'_>>,
        payload_length: u64,
        page: u64,
    ) -> Option<Vec<u8>> {
        let offset = offset_behind_payload(payload_length, page) - size_of::<u64>() as u64;
        bun_exe_format::elf_symbols::append_symbols(
            of_image.map(|it| (it.table, it.image_offset)),
            offset + u64::from(self.code)..offset + u64::from(self.data),
            (self.symbols.iter()).map(|&[at, size, name]| [at - self.code, size, name]),
            &self.names,
        )
    }
}
