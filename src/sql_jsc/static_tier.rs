//! `Bun.SQL` for the static tier, which has no VM: the protocols, the statements and the values of rows.
//! Sockets, timers and callbacks are in `packages/bun-static/runtime/system/sql-*.js`, which gets
//! here through `StaticSQL.h`. Nothing here calls the program.

use core::ffi::c_void;

use bun_collections::OffsetByteList;
use bun_core::fmt::{ConnTimeoutKind, fmt_conn_timeout};
use bun_jsc::static_results::List;
use bun_sql::shared::ColumnIdentifier;

use crate::shared::sql_data_cell::SQLDataCell;

mod mysql;
mod postgres;

/// In place of a request, a statement or an event.
const NONE: i32 = -1;

struct Session {
    wire: Wire,
    protocol: Protocol,
}

#[derive(Default)]
struct Wire {
    input: OffsetByteList,
    output: Vec<u8>,
    /// Earlier output, which the socket had no room for.
    unsent: OffsetByteList,
}

impl Wire {
    fn consume(&mut self, count: usize) {
        consume(&mut self.input, count);
    }
}

/// An idle connection keeps no buffer.
fn consume(bytes: &mut OffsetByteList, count: usize) {
    bytes.consume(count);
    if bytes.is_empty() {
        *bytes = OffsetByteList::default();
    }
}

enum Protocol {
    Postgres(Box<postgres::Postgres>),
    MySQL(Box<mysql::MySQL>),
}

impl Session {
    fn new(protocol: Protocol) -> Box<Session> {
        Box::new(Session {
            wire: Wire::default(),
            protocol,
        })
    }

    fn postgres(&mut self) -> (&mut postgres::Postgres, &mut Wire) {
        let Protocol::Postgres(it) = &mut self.protocol else {
            unreachable!()
        };
        (it, &mut self.wire)
    }

    fn mysql(&mut self) -> (&mut mysql::MySQL, &mut Wire) {
        let Protocol::MySQL(it) = &mut self.protocol else {
            unreachable!()
        };
        (it, &mut self.wire)
    }
}

fn add_name<'a>(out: &'a List, column: &ColumnIdentifier) -> &'a List {
    match column {
        ColumnIdentifier::Name(name) | ColumnIdentifier::Duplicate(name) => out.text(name),
        ColumnIdentifier::Index(index) => out.text(index.to_string().as_bytes()),
    }
}

/// `RowSink` in `SQLRows.h`.
#[repr(C)]
struct RowSink {
    context: *mut c_void,
    add: extern "C" fn(*mut c_void, *const SQLDataCell, usize) -> bool,
    is_raw: bool,
    has_bigints: bool,
}

impl RowSink {
    /// `false`: it wants no more.
    fn add(&self, cells: &[SQLDataCell]) -> bool {
        (self.add)(self.context, cells.as_ptr(), cells.len())
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__free(_: Box<Session>) {}

/// Sends or gives some of the output. Returns whether there was any.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__sqlOutput(session: &mut Session, out: List, socket: i32) -> i32 {
    let Wire { output, unsent, .. } = &mut session.wire;
    if unsent.is_empty() {
        unsent.byte_list = core::mem::take(output);
    }
    if unsent.is_empty() {
        return 0;
    }
    consume(unsent, out.output(socket, unsent.remaining()));
    1
}

/// After a read has said that rows come next.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__rows(session: &mut Session, sink: &RowSink) {
    match &mut session.protocol {
        Protocol::Postgres(it) => it.read_rows(&mut session.wire, sink),
        Protocol::MySQL(it) => it.read_rows(&mut session.wire, sink),
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__sqlTimeoutText(
    _: &mut Session,
    out: List,
    kind: u32,
    ms: u32,
) -> i32 {
    use ConnTimeoutKind::{Connection, Idle, MaxLifetime};
    let kind = [Idle, Connection, MaxLifetime][kind as usize];
    out.text(fmt_conn_timeout(kind, ms, "").to_string().as_bytes());
    0
}
