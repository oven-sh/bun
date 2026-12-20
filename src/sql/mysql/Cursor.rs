//! For `query.cursor()`. The server sends the whole result, and the reader of the reply takes a row of it when the
//! consumer has asked for one. No socket and no JS.

#![forbid(unsafe_code)]

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cursor {
    /// `wanted` rows complete the batch that the consumer waits for, and `held` are read for it.
    Open { wanted: u32, held: u32 },
    /// The consumer left, and what is left of the rows is dropped. `retire`: the connection runs nothing else,
    /// and closes rather than wait for more of the reply.
    Closed { retire: bool },
    /// The reply is over, or the consumer was told how it ended.
    Ended,
}

/// What the reader does with the next row of the reply.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Row {
    Read,
    /// Read and not decoded.
    Drop,
    /// It stays in the read buffer until the consumer asks.
    Wait,
}

impl Cursor {
    /// The first batch has `rows` rows.
    pub fn new(rows: u32) -> Self {
        Cursor::Open {
            wanted: rows,
            held: 0,
        }
    }

    /// The consumer asks for the next `rows` rows. `false`: it left, or the reply is over.
    pub fn ask(&mut self, rows: u32) -> bool {
        let Cursor::Open { wanted, .. } = self else {
            return false;
        };
        *wanted = rows;
        true
    }

    /// `false`: it was closed before, or the reply is over.
    pub fn close(&mut self, retire: bool) -> bool {
        let open = matches!(self, Cursor::Open { .. });
        if open {
            *self = Cursor::Closed { retire };
        }
        open
    }

    /// `rejected`: user code has its answer, so no more rows are kept.
    pub fn next_row(&self, rejected: bool) -> Row {
        match self {
            Cursor::Open { wanted: 0, .. } if !rejected => Row::Wait,
            Cursor::Open { .. } if !rejected => Row::Read,
            _ => Row::Drop,
        }
    }

    /// A row was read. `true`: the batch is complete.
    pub fn on_row(&mut self) -> bool {
        let Cursor::Open { wanted, held } = self else {
            return false;
        };
        *wanted = wanted.saturating_sub(1);
        *held = if *wanted == 0 { 0 } else { *held + 1 };
        *wanted == 0
    }

    /// A result ended: the rows that were read for a batch are one, whatever their number.
    pub fn on_result(&mut self) {
        if let Cursor::Open { held: 1.., .. } = self {
            *self = Cursor::Open { wanted: 0, held: 0 };
        }
    }

    /// Whether the connection closes once it has nothing more of the reply to read.
    pub fn retires(&self) -> bool {
        matches!(self, Cursor::Closed { retire: true })
    }
}
