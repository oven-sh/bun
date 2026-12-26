//! The half of `PostgresSQLConnection.rs` that runs no JS. The other half is `sql-postgres.js`.

use core::cell::Cell;

use bun_boringssl_sys::SSL;
use bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING;
use bun_core::ffi::FfiSlice;
use bun_jsc::JsCell;
use bun_ptr::RefPtr;
use bun_sql::postgres::handshake::{ChannelBinding, ConnectionStrings, Handshake, Phase, Refusal};
use bun_sql::postgres::pipeline::{self, Cached, OnCancel, OnError, Protocol, Step, Turn};
use bun_sql::postgres::postgres_protocol::{self as protocol, NewReader};
use bun_sql::postgres::postgres_types::{ResultFormats, Tag};
use bun_sql::postgres::{AnyPostgresError, CommandTag, PostgresErrorOptions, frontend};

use super::{List, NONE, RowSink, Session, Wire, add_name};
use crate::postgres::data_cell::Putter;
use crate::postgres::postgres_request::{array_kind, begin_bind, end_bind, write_before_bind};
use crate::postgres::postgres_sql_connection::copy_stream::copy_fail_message;
use crate::postgres::postgres_sql_statement::{Columns, Error, StatementCache, declared};
use crate::postgres::protocol::error_response_jsc::with_options;
use crate::postgres::types::date;
use crate::postgres::{PostgresSQLStatement, error_jsc};
use crate::shared::connection_ctor_args::SSL_MODES;

type Result<T> = core::result::Result<T, AnyPostgresError>;
type Entry = pipeline::Entry<Request, Error, JsCell<Columns>>;

pub(super) struct Postgres {
    handshake: Handshake,
    pipeline: pipeline::Pipeline<Request, Error, JsCell<Columns>>,
    statements: StatementCache,
    names_statements: bool,
    /// By the slot of the request.
    turns: Vec<Turn>,
    writing: Option<Writing>,
    /// The statement has these once the program has renamed them. Its request may be gone by then.
    described: Option<(RefPtr<PostgresSQLStatement>, Columns)>,
    /// The last message had another length than it said. That fails once its event is handled.
    is_out_of_step: bool,
    /// Why the next row was left in the input, and whether only one of its values is at fault.
    bad_row: Option<(AnyPostgresError, bool)>,
}

struct Request {
    /// Where JS has it.
    slot: i32,
    query: Box<[u8]>,
    formats: Cell<ResultFormats>,
}

/// The request at the end of the output.
struct Writing {
    turn: Turn,
    step: Step,
    /// The length of the output before it.
    start: usize,
    /// The length of its Bind, and where the format of the next parameter is.
    bind: Result<Option<(frontend::Length, usize)>>,
}

/// The last item of what a read gives.
enum Event {
    Failed,
    TlsReply,
    Output,
    Key,
    Notification,
    Parameters,
    Columns,
    Undecodable,
    Result,
    Ready,
    Retry,
    Refused,
    Copy,
    CopyData,
    CopyDone,
}

/// Where JS has what it knows of a named statement.
fn key_of(statement: &PostgresSQLStatement) -> i32 {
    let number = statement
        .name
        .get(1..)
        .and_then(bun_core::fmt::parse_decimal::<u64>);
    number.map_or(NONE, |number| number as i32 & i32::MAX)
}

/// The slot of a request that has left the queue, and how it has ended.
fn ended(entry: Option<Entry>) -> i32 {
    entry.map_or(NONE, |it| {
        it.request.slot * 4 + i32::from(it.keeps_error()) * 2 + i32::from(it.is_rejected())
    })
}

fn add_error(out: &List, message: &[u8], options: &PostgresErrorOptions) {
    out.text(message).text(options.code);
    let mut count = 2;
    for (name, value) in error_jsc::optional_fields(options) {
        if let Some(value) = value {
            out.text(name).text(value);
            count += 2;
        }
    }
    out.group(count);
}

fn add_response(out: &List, err: &protocol::ErrorResponse) {
    with_options(err, |message, options| add_error(out, message, options));
}

/// An error without a code stands for a lack of memory.
fn failed(out: &List, message: &str, err: AnyPostgresError) -> Event {
    let code = error_jsc::code_of(err).unwrap_or_default();
    out.text(message.as_bytes()).text(code).group(2);
    Event::Failed
}

fn refused(out: &List, refusal: &Refusal) -> Event {
    failed(out, &refusal.message, refusal.error)
}

/// Whether all of the next message is there, and of this kind.
fn comes_next(input: &[u8], kind: u8) -> bool {
    let (cursor, start) = (Cell::new(1), Cell::new(0));
    input.first() == Some(&kind) && NewReader::new(input, &cursor, &start).peek_length().is_ok()
}

impl Postgres {
    /// `None`: the rows of the head come next.
    fn read(
        &mut self,
        reader: &NewReader<'_>,
        output: &mut Vec<u8>,
        mut ssl: Option<&mut SSL>,
        out: &List,
    ) -> Result<Option<Event>> {
        if let Phase::SslRequest { .. } = self.handshake.phase() {
            return Ok(Some(match self.handshake.on_ssl_reply(reader.int()?) {
                Ok(uses_tls) => {
                    out.number(uses_tls);
                    Event::TlsReply
                }
                Err(refusal) => refused(out, &refusal),
            }));
        }
        while !self.is_out_of_step {
            reader.mark_message_start();
            let kind = reader.int::<u8>()?;
            let (before, length) = reader.peek_length()?;
            if kind == b'D' && self.bad_row.is_none() && self.pipeline.executed()?.is_some() {
                return Ok(None);
            }
            let event = self.on_message(kind, reader, output, ssl.as_deref_mut(), out)?;
            self.is_out_of_step = kind != b'd' && reader.peek().len() != before - length;
            if event.is_some() {
                return Ok(event);
            }
        }
        Err(AnyPostgresError::InvalidMessage)
    }

    /// Adds nothing to `out` unless there is an event.
    fn on_message(
        &mut self,
        kind: u8,
        reader: &NewReader<'_>,
        output: &mut Vec<u8>,
        ssl: Option<&mut SSL>,
        out: &List,
    ) -> Result<Option<Event>> {
        let pipeline = &mut self.pipeline;
        match kind {
            b'D' => match (self.bad_row.take(), pipeline.executed()?) {
                (Some((err, false)), Some(_)) => return Err(err),
                (Some((err, true)), Some(head)) => {
                    reader.skip_message()?;
                    failed(out.number(head.request.slot), "Failed to read data", err);
                    return Ok(Some(Event::Undecodable));
                }
                _ => reader.skip_message()?,
            },
            b'd' => {
                let mut data = reader.body()?.to_vec();
                while comes_next(reader.peek(), kind) {
                    reader.int::<u8>()?;
                    data.extend_from_slice(reader.body()?);
                }
                out.bytes(&data);
                return Ok(Some(Event::CopyData));
            }
            b'A' => {
                let notification = protocol::NotificationResponse::decode_internal(reader)?;
                out.text(notification.channel).text(notification.payload);
                return Ok(Some(Event::Notification));
            }
            b'S' => _ = protocol::ParameterStatus::decode_internal(reader)?,
            b'Z' => {
                let status = protocol::ReadyForQuery::decode_internal(reader)?.transaction_status;
                out.number(self.handshake.on_ready_for_query()?);
                out.number(ended(pipeline.on_ready_for_query(status)));
                return Ok(Some(Event::Ready));
            }
            b'C' if pipeline.executed()?.is_none() => reader.skip_message()?,
            b'C' => {
                let tag = protocol::CommandComplete::decode_internal(reader)?.command_tag;
                return self.on_result(tag, out).map(Some);
            }
            b'I' => {
                reader.eat_message(&protocol::EMPTY_QUERY_RESPONSE)?;
                if pipeline.executed()?.is_some() {
                    return self.on_result(b"", out).map(Some);
                }
            }
            b'1' => {
                reader.eat_message(&protocol::PARSE_COMPLETE)?;
                pipeline.on_parse_complete()?;
            }
            b'2' => {
                reader.eat_message(&protocol::BIND_COMPLETE)?;
                pipeline.on_bind_complete()?;
            }
            b'n' => {
                reader.eat_message(&protocol::NO_DATA)?;
                pipeline.on_bind_complete()?;
            }
            b'3' => reader.eat_message(&protocol::CLOSE_COMPLETE)?,
            b't' => {
                let types = protocol::ParameterDescription::decode_internal(reader)?.parameters;
                pipeline.on_parameter_description(types)?;
                let head = pipeline.head()?;
                out.number(head.request.slot);
                for &oid in head.statement.described() {
                    out.number(oid);
                }
                out.group(head.statement.described().len());
                return Ok(Some(Event::Parameters));
            }
            b'T' => {
                let fields = protocol::RowDescription::decode_internal(reader)?
                    .fields
                    .into_vec();
                pipeline.on_row_description()?;
                let head = pipeline.head()?;
                if head.statement.failure().is_none() {
                    out.number(head.request.slot);
                    for field in &fields {
                        add_name(out, &field.name_or_index).number(field.type_oid);
                        out.number(field.table_oid).number(field.attribute_number);
                    }
                    out.group(fields.len() * 4);
                    let columns = Columns {
                        fields,
                        ..Default::default()
                    };
                    self.described = Some((head.statement.clone(), columns));
                    return Ok(Some(Event::Columns));
                }
            }
            b'R' => {
                return Ok(
                    match self.handshake.authenticate(reader.body()?, ssl, output) {
                        Ok(has_replied) => has_replied.then_some(Event::Output),
                        Err(refusal) => Some(refused(out, &refusal)),
                    },
                );
            }
            b'K' => {
                out.bytes(&protocol::BackendKeyData::decode_internal(reader)?.cancel_request());
                return Ok(Some(Event::Key));
            }
            b'E' => {
                let err = protocol::ErrorResponse::decode_internal(reader)?;
                return Ok(Some(self.on_error(err, out)));
            }
            b'N' => protocol::NoticeResponse::skip(reader)?,
            b'G' | b'H' => {
                reader.skip_message()?;
                let head = pipeline.head()?;
                out.number(head.request.slot)
                    .number(head.is_simple())
                    .number(kind == b'G');
                return Ok(Some(Event::Copy));
            }
            b'c' => {
                reader.skip_message()?;
                return Ok(Some(Event::CopyDone));
            }
            b'W' => {
                let message = "Streaming replication is not supported";
                return Ok(Some(failed(
                    out,
                    message,
                    AnyPostgresError::CopyNotSupported,
                )));
            }
            _ => reader.skip_message()?,
        }
        Ok(None)
    }

    fn on_result(&mut self, tag: &[u8], out: &List) -> Result<Event> {
        let head = self.pipeline.on_result()?;
        // A command without rows has no RowDescription.
        if !head.statement.is_named() {
            head.statement.take_described();
            head.statement.columns.take();
        }
        out.number(head.request.slot);
        let known = |number: u8, count| out.number(number).number(count as f64);
        match CommandTag::init(tag) {
            CommandTag::Insert(count) => known(1, count),
            CommandTag::Delete(count) => known(2, count),
            CommandTag::Update(count) => known(3, count),
            CommandTag::Merge(count) => known(4, count),
            CommandTag::Select(count) => known(5, count),
            CommandTag::Move(count) => known(6, count),
            CommandTag::Fetch(count) => known(7, count),
            CommandTag::Copy(count) => known(8, count),
            CommandTag::Other(name) => out.text(name).number(0),
        };
        Ok(Event::Result)
    }

    fn on_error(&mut self, err: protocol::ErrorResponse, out: &List) -> Event {
        add_response(out, &err);
        if !matches!(self.handshake.phase(), Phase::Ready { .. }) || err.is_fatal() {
            return Event::Failed;
        }
        let replace = |head: &Entry| {
            self.statements
                .replace(&head.request.query, &head.statement)
        };
        let Some((head, outcome)) =
            self.pipeline
                .on_error(err.kind(), Error::Protocol(err), replace)
        else {
            return Event::Failed;
        };
        out.number(head.request.slot)
            .number(key_of(&head.statement));
        match outcome {
            OnError::Retry { cancelled } => {
                out.number(cancelled);
                Event::Retry
            }
            OnError::Fail { keep_error, cached } => {
                out.number(keep_error)
                    .number(matches!(cached, Cached::Forget));
                match cached {
                    Cached::Keep => {}
                    Cached::Forget => self.statements.remove(&head.statement),
                    Cached::Close => self.statements.discard(&head.statement),
                }
                Event::Refused
            }
        }
    }

    pub(super) fn read_rows(&mut self, wire: &mut Wire, sink: &RowSink) {
        let Ok(Some(head)) = self.pipeline.executed() else {
            return;
        };
        let (cursor, start) = (Cell::new(0), Cell::new(0));
        let reader = NewReader::new(wire.input.remaining(), &cursor, &start);
        let mut putter = Putter {
            list: Default::default(),
            fields: &head.statement.columns.get().fields,
            formats: head.request.formats.get(),
            bigint: sink.has_bigints,
        };
        let mut has_bad_value = false;
        let mut read_row = || {
            reader.int::<u8>()?;
            let (before, length) = reader.peek_length()?;
            putter.list.clear();
            protocol::DataRow::decode((), &reader, |(), index, bytes| match sink.is_raw {
                true => putter.put_raw(index, bytes),
                false => putter
                    .put(index, bytes)
                    .inspect_err(|_| has_bad_value = true),
            })?;
            if reader.peek().len() != before - length {
                return Err(AnyPostgresError::InvalidMessage);
            }
            reader.mark_message_start();
            putter.put_missing();
            Ok(sink.add(&putter.list) && comes_next(reader.peek(), b'D'))
        };
        let failure = loop {
            match read_row() {
                Ok(true) => {}
                outcome => break outcome.err(),
            }
        };
        self.bad_row = failure.map(|err| (err, has_bad_value));
        wire.consume(start.get());
    }
}

/// `texts`: the arguments of `ConnectionStrings::new`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresOpen(
    texts: &[FfiSlice<'_>; 6],
    ssl_mode: u32,
    channel_binding: u32,
    names_statements: bool,
) -> Box<Session> {
    let [user, password, scram, database, query, path] = texts.each_ref().map(|it| it.as_slice());
    let pipelines = BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING.get() != Some(true);
    Session::new(super::Protocol::Postgres(Box::new(Postgres {
        handshake: Handshake::new(
            ConnectionStrings::new(user, password, scram, database, query, path),
            SSL_MODES[ssl_mode as usize],
            ChannelBinding::ALL[channel_binding as usize],
        ),
        pipeline: pipeline::Pipeline::new(names_statements && pipelines),
        statements: StatementCache::default(),
        names_statements,
        turns: Vec::new(),
        writing: None,
        described: None,
        is_out_of_step: false,
        bad_row: None,
    })))
}

/// Takes more input. Gives an event, or returns the slot of the request whose rows come next.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresRead(
    session: &mut Session,
    out: List,
    ssl: Option<&mut SSL>,
    more: FfiSlice<'_>,
) -> i32 {
    let (this, wire) = session.postgres();
    if let Some((statement, columns)) = this.described.take() {
        statement.columns.set(columns);
    }
    wire.input.byte_list.extend_from_slice(more.as_slice());
    let (cursor, start) = (Cell::new(0), Cell::new(0));
    let reader = NewReader::new(wire.input.remaining(), &cursor, &start);
    let event = match this.read(&reader, &mut wire.output, ssl, &out) {
        Ok(Some(event)) => event,
        Ok(None) => {
            wire.consume(start.get());
            return this.pipeline.head().map_or(NONE, |head| head.request.slot);
        }
        Err(AnyPostgresError::ShortRead) => {
            wire.consume(start.get());
            return NONE;
        }
        Err(err) => failed(&out, "Failed to read data", err),
    };
    wire.consume(match event {
        // What follows is not a reply to anything.
        Event::TlsReply | Event::Failed => wire.input.len(),
        _ => cursor.get(),
    });
    if let Event::Notification = event {
        out.number(!this.is_out_of_step);
    }
    out.number(event as u8);
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresAskForTLS(session: &mut Session, _: List) -> i32 {
    let (this, wire) = session.postgres();
    this.handshake.request_tls(|bytes| {
        wire.output.extend_from_slice(bytes);
        bytes.len()
    });
    0
}

/// Sends the StartupMessage, or this CancelRequest. Gives an error if it cannot.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresStart(
    session: &mut Session,
    out: List,
    cancel: FfiSlice<'_>,
) -> i32 {
    let (this, wire) = session.postgres();
    if let Ok(packet) = cancel.as_slice().try_into() {
        this.handshake.send_cancel(packet, &mut wire.output);
    } else if let Err(err) = this.handshake.send_startup(&mut wire.output) {
        failed(&out, "Failed to write startup message", err);
    }
    0
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresStatus(session: &mut Session, _: List) -> i32 {
    let (this, _) = session.postgres();
    i32::from(this.handshake.in_sasl()) * 2 + i32::from(this.pipeline.in_transaction())
}

/// Returns the key of its statement. `types` has two bytes for each parameter, with all bits set for NULL.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresEnqueue(
    session: &mut Session,
    _: List,
    slot: i32,
    query: FfiSlice<'_>,
    types: FfiSlice<'_>,
    is_simple: bool,
    describe_first: bool,
) -> i32 {
    let ((this, _), query) = (session.postgres(), query.as_slice());
    let types = types
        .as_slice()
        .as_chunks()
        .0
        .iter()
        .map(|&oid| u16::from_le_bytes(oid));
    let types: Vec<_> = types
        .map(|oid| (oid != u16::MAX).then(|| oid.into()))
        .collect();
    let statement = match this.names_statements && !is_simple {
        true => this.statements.get_or_add(query, &types),
        false => PostgresSQLStatement::new(None, declared(&types), JsCell::default()),
    };
    let protocol = match is_simple {
        true => Protocol::Simple,
        false => Protocol::Extended { describe_first },
    };
    let key = key_of(&statement);
    let request = Request {
        slot,
        query: query.into(),
        formats: Cell::new(ResultFormats::Text),
    };
    let turn = this.pipeline.push(request, statement, protocol);
    match this.turns.get_mut(slot as usize) {
        Some(place) => *place = turn,
        None => this.turns.push(turn),
    }
    key
}

/// The slot of the request that can be written now, whether it has a Bind, and whether it has failed instead.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresNext(session: &mut Session, _: List) -> i32 {
    let (this, wire) = session.postgres();
    this.pipeline
        .next(wire.output.len())
        .map_or(NONE, |(next, step)| {
            let binds = matches!(step, Some(Step::Bind | Step::Parse { bind: true, .. }));
            next.request.slot * 4 + i32::from(binds) * 2 + i32::from(step.is_none())
        })
}

/// Gives what the statement of that request has failed with.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresFailure(session: &mut Session, out: List) -> i32 {
    if let Some((next, _)) = session.postgres().0.pipeline.next(0)
        && let Some(Error::Protocol(err)) = next.statement.failure()
    {
        add_response(&out, err);
    }
    0
}

/// Writes that request up to its parameters. Gives the keys of the statements that it has closed.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresBegin(session: &mut Session, out: List, is_raw: bool) -> i32 {
    let (this, Wire { output, .. }) = session.postgres();
    let start = output.len();
    let Some((next, Some(step))) = this.pipeline.next(start) else {
        return 0;
    };
    if let Step::Parse { .. } = step {
        while let Some(evicted) = this.statements.evict() {
            let _ = frontend::close_statement(output, &evicted.name);
            out.number(key_of(&evicted));
        }
    }
    let (request, statement) = (&next.request, &*next.statement);
    let bind = write_before_bind(output, statement, step, is_raw, || &*request.query).and_then(
        |formats| {
            let Some(formats) = formats else {
                return Ok(None);
            };
            request.formats.set(formats);
            begin_bind(output, statement).map(Some)
        },
    );
    this.writing = Some(Writing {
        turn: next.turn(),
        step,
        start,
        bind,
    });
    0
}

/// `kind` is as in `sql-postgres.js`.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresBind(
    session: &mut Session,
    _: List,
    kind: u32,
    number: f64,
    data: FfiSlice<'_>,
) -> i32 {
    let (this, Wire { output, .. }) = session.postgres();
    let Some(writing) = &mut this.writing else {
        return 0;
    };
    let Ok(Some((_, format))) = &mut writing.bind else {
        return 0;
    };
    *format += 2;
    if kind == 0 {
        output.extend_from_slice(&(-1i32).to_be_bytes());
        return 0;
    }
    if kind != 1 {
        output[*format - 1] = 1;
    }
    let length = frontend::Length::reserve(output);
    match kind {
        1 | 2 => output.extend_from_slice(data.as_slice()),
        3 => output.push(number as u8),
        4 => output.extend_from_slice(&(number as i32).to_be_bytes()),
        5 => output.extend_from_slice(&number.to_be_bytes()),
        _ => output.extend_from_slice(&date::to_microseconds(number).to_be_bytes()),
    }
    if let Err(err) = length.end_value(output) {
        writing.bind = Err(err);
    }
    0
}

/// What `arrayLiteral` is told about a type, if that is an array.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresArrayForm(oid: u32) -> i32 {
    let tag = Tag::from_oid(oid);
    tag.array_element().map_or(NONE, |_| array_kind(tag))
}

/// Gives an error if the request could not be written.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresEnd(session: &mut Session, out: List) -> i32 {
    let (this, Wire { output, .. }) = session.postgres();
    let Some(writing) = this.writing.take() else {
        return 0;
    };
    let outcome = writing
        .bind
        .and_then(|bind| match (bind, this.pipeline.next(writing.start)) {
            (Some((length, _)), Some((next, _))) => {
                end_bind(output, &next.statement, length, next.request.formats.get())
            }
            _ => Ok(()),
        });
    match outcome {
        Ok(()) => assert!(this.pipeline.wrote(writing.turn, writing.step)),
        Err(err) => _ = failed(&out, "Failed to write query", err),
    }
    0
}

/// Sends a message of a COPY. Returns the length of the output.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresSend(
    session: &mut Session,
    _: List,
    kind: u8,
    body: FfiSlice<'_>,
) -> i32 {
    let output = &mut session.wire.output;
    let outcome = match kind {
        b'f' => frontend::copy_fail(output, copy_fail_message(body.as_slice())),
        _ => frontend::message(output, kind, &[body.as_slice()]),
    };
    match outcome {
        Ok(()) => output.len().try_into().unwrap_or(i32::MAX),
        Err(_) => NONE,
    }
}

/// Takes an unwritten request out of the queue, or without a slot the head.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresRemove(session: &mut Session, _: List, slot: i32) -> i32 {
    let (this, _) = session.postgres();
    ended(match slot {
        NONE => this.pipeline.pop(),
        _ => this.pipeline.unqueue(this.turns[slot as usize]),
    })
}

/// Whether the program has yet to hear of it.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresReject(session: &mut Session, _: List, slot: u32) -> i32 {
    let (this, _) = session.postgres();
    this.pipeline
        .reject(this.turns[slot as usize])
        .is_some()
        .into()
}

/// The program has thrown at the name of a column. JS keeps the error.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresDiscard(session: &mut Session, _: List) -> i32 {
    let (this, _) = session.postgres();
    if let Some((statement, _)) = this.described.take() {
        statement.fail(Error::Protocol(protocol::ErrorResponse {
            messages: Default::default(),
        }));
        this.statements.discard(&statement);
    }
    0
}

/// The slot of the head, unless the program has seen it rejected.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresHead(session: &mut Session, _: List) -> i32 {
    let head = session.postgres().0.pipeline.head().ok();
    head.filter(|head| !head.is_rejected())
        .map_or(NONE, |head| head.request.slot)
}

/// Whether a CancelRequest is on its way for it, whether the backend is at work on it, and whether the program waits for it.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresStage(session: &mut Session, _: List, slot: u32) -> i32 {
    let (this, _) = session.postgres();
    let turn = this.turns[slot as usize];
    let running = this.pipeline.running(turn);
    running.map_or(0, |it| i32::from(it.is_cancelling()) * 4 + 2)
        + i32::from(this.pipeline.live(turn).is_some())
}

/// Nothing to do, out of the queue, in flight, or in flight and may run: 0 to 3.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresCancel(session: &mut Session, _: List, slot: u32) -> i32 {
    let (this, _) = session.postgres();
    match this.pipeline.cancel(this.turns[slot as usize]) {
        None => 0,
        Some(OnCancel::Unqueued(_)) => 1,
        Some(OnCancel::InFlight { may_run }) => 2 + i32::from(may_run),
    }
}

/// The slot of the head, if a CancelRequest is to be sent for it now.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresToStop(session: &mut Session, _: List) -> i32 {
    let pipeline = &session.postgres().0.pipeline;
    let head = pipeline.to_stop().and_then(|_| pipeline.head().ok());
    head.map_or(NONE, |head| head.request.slot)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticSQL__postgresNoteCancel(
    session: &mut Session,
    _: List,
    is_on_its_way: bool,
) -> i32 {
    let pipeline = &mut session.postgres().0.pipeline;
    match is_on_its_way {
        true => pipeline.on_cancel_dialed(),
        false => pipeline.on_cancel_ended(),
    }
    0
}
