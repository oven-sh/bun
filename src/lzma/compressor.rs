use crate::check::{self, Check};
use crate::converter::{Converter, pull};
use crate::encoder::Encoder;
use crate::filter::round_up_less_one;
use crate::{Error, Filter, Result, require, transfer, xz};

struct Block {
    header: Vec<u8>,
    check_id: u32,
    check: Check,
    unpadded_len: u64,
    uncompressed_len: u64,
}

pub struct Compressor {
    encoder: Encoder,
    converters: Vec<Converter>,
    block: Option<Block>,
    out: Vec<u8>,
    delivered: usize,
}

impl Compressor {
    pub fn raw(filters: &[Filter]) -> Result<Self> {
        let (last, others) = Filter::split_chain(filters)?;
        Ok(Self {
            encoder: Encoder::new(last)?,
            converters: others
                .iter()
                .rev()
                .map(|filter| Converter::new(filter, true))
                .collect::<Result<_>>()?,
            block: None,
            out: Vec::new(),
            delivered: 0,
        })
    }

    pub fn alone(filter: &Filter) -> Result<Self> {
        let raw = Self::raw(core::slice::from_ref(filter))?;
        let dictionary_len = round_up_less_one(filter.dictionary_len) + 1;
        let out = [
            Filter {
                dictionary_len,
                ..*filter
            }
            .properties()?,
            vec![0xff; 8],
        ]
        .concat();
        Ok(Self { out, ..raw })
    }

    pub fn xz(filters: &[Filter], check_id: u32) -> Result<Self> {
        let has_reserved_id = filters
            .iter()
            .any(|filter| filter.id >= xz::FIRST_RESERVED_ID);
        require(
            check_id <= check::MAX_ID && !filters.is_empty() && !has_reserved_id,
            Error::Misuse,
        )?;
        require(check::is_supported(check_id), Error::UnsupportedCheck)?;
        let (raw, header) = (Self::raw(filters)?, xz::block_header(filters)?);
        let block = Block {
            header,
            check_id,
            check: Check::new(check_id),
            unpadded_len: 0,
            uncompressed_len: 0,
        };
        Ok(Self {
            block: Some(block),
            out: xz::header(check_id),
            ..raw
        })
    }

    fn produce(&mut self, input: &mut &[u8], finishes: bool) -> Result<()> {
        let (all, window) = (*input, &mut self.encoder.window);
        let mut source =
            |room: &mut [u8]| Ok((transfer(input, room), finishes && input.is_empty()));
        let (count, is_complete) = pull(
            &mut self.converters,
            &mut source,
            window.room(all.len() + 128)?,
        )?;
        window.did_fill(count, is_complete);
        let Some(block) = &mut self.block else {
            self.encoder.run(&mut self.out);
            return Ok(());
        };
        block.check.update(&all[..all.len() - input.len()]);
        block.uncompressed_len += (all.len() - input.len()) as u64;
        let mut index = xz::Index::default();
        if block.uncompressed_len > 0 {
            self.out.append(&mut block.header);
            self.encoder.run(&mut self.out);
            block.unpadded_len += self.out.len() as u64;
            if !is_complete {
                return Ok(());
            }
            self.out
                .extend(&[0; 3][..(block.unpadded_len.wrapping_neg() % 4) as usize]);
            self.out.extend(block.check.finish());
            index.add(
                block.unpadded_len + check::len(block.check_id) as u64,
                block.uncompressed_len,
            );
        }
        let index = index.to_bytes();
        self.out.extend(&index);
        self.out.extend(xz::footer(block.check_id, index.len()));
        Ok(())
    }

    /// Advances both slices, and tells whether the stream is complete.
    pub fn step(
        &mut self,
        input: &mut &[u8],
        output: &mut &mut [u8],
        finishes: bool,
    ) -> Result<bool> {
        loop {
            let count = transfer(&mut &self.out[self.delivered..], output);
            _ = output.split_off_mut(..count);
            self.delivered += count;
            let (is_delivered, is_complete) = (
                self.delivered == self.out.len(),
                self.encoder.window.is_complete,
            );
            if !is_delivered || is_complete || (input.is_empty() && !finishes) {
                return Ok(is_delivered && is_complete);
            }
            self.out.clear();
            self.delivered = 0;
            self.produce(input, finishes)?;
        }
    }
}
