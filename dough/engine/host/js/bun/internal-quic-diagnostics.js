// From Bun's src/js/internal/quic/diagnostics by tools/port-node.ts
"use strict";
var { builtinChannel } = require("internal/bun/shared"), onEndpointCreatedChannel = builtinChannel("quic.endpoint.created"), onEndpointListeningChannel = builtinChannel("quic.endpoint.listen"), onEndpointClosingChannel = builtinChannel("quic.endpoint.closing"), onEndpointClosedChannel = builtinChannel("quic.endpoint.closed"), onEndpointErrorChannel = builtinChannel("quic.endpoint.error"), onEndpointBusyChangeChannel = builtinChannel("quic.endpoint.busy.change"), onEndpointClientSessionChannel = builtinChannel("quic.session.created.client"), onEndpointServerSessionChannel = builtinChannel("quic.session.created.server"), onSessionOpenStreamChannel = builtinChannel("quic.session.open.stream"), onSessionReceivedStreamChannel = builtinChannel("quic.session.received.stream"), onSessionSendDatagramChannel = builtinChannel("quic.session.send.datagram"), onSessionUpdateKeyChannel = builtinChannel("quic.session.update.key"), onSessionClosingChannel = builtinChannel("quic.session.closing"), onSessionClosedChannel = builtinChannel("quic.session.closed"), onSessionReceiveDatagramChannel = builtinChannel("quic.session.receive.datagram"), onSessionReceiveDatagramStatusChannel = builtinChannel("quic.session.receive.datagram.status"), onSessionPathValidationChannel = builtinChannel("quic.session.path.validation"), onSessionNewTokenChannel = builtinChannel("quic.session.new.token"), onSessionTicketChannel = builtinChannel("quic.session.ticket"), onSessionVersionNegotiationChannel = builtinChannel("quic.session.version.negotiation"), onSessionOriginChannel = builtinChannel("quic.session.receive.origin"), onSessionHandshakeChannel = builtinChannel("quic.session.handshake"), onSessionGoawayChannel = builtinChannel("quic.session.goaway"), onSessionEarlyRejectedChannel = builtinChannel("quic.session.early.rejected"), onStreamClosedChannel = builtinChannel("quic.stream.closed"), onStreamHeadersChannel = builtinChannel("quic.stream.headers"), onStreamTrailersChannel = builtinChannel("quic.stream.trailers"), onStreamInfoChannel = builtinChannel("quic.stream.info"), onStreamResetChannel = builtinChannel("quic.stream.reset"), onStreamBlockedChannel = builtinChannel("quic.stream.blocked"), onSessionErrorChannel = builtinChannel("quic.session.error"), onEndpointConnectChannel = builtinChannel("quic.endpoint.connect"), in_default = {
  onEndpointCreatedChannel,
  onEndpointListeningChannel,
  onEndpointClosingChannel,
  onEndpointClosedChannel,
  onEndpointErrorChannel,
  onEndpointBusyChangeChannel,
  onEndpointClientSessionChannel,
  onEndpointServerSessionChannel,
  onSessionOpenStreamChannel,
  onSessionReceivedStreamChannel,
  onSessionSendDatagramChannel,
  onSessionUpdateKeyChannel,
  onSessionClosingChannel,
  onSessionClosedChannel,
  onSessionReceiveDatagramChannel,
  onSessionReceiveDatagramStatusChannel,
  onSessionPathValidationChannel,
  onSessionNewTokenChannel,
  onSessionTicketChannel,
  onSessionVersionNegotiationChannel,
  onSessionOriginChannel,
  onSessionHandshakeChannel,
  onSessionGoawayChannel,
  onSessionEarlyRejectedChannel,
  onStreamClosedChannel,
  onStreamHeadersChannel,
  onStreamTrailersChannel,
  onStreamInfoChannel,
  onStreamResetChannel,
  onStreamBlockedChannel,
  onSessionErrorChannel,
  onEndpointConnectChannel
};
module.exports = in_default;

// From src/js/internal/quic/diagnostics.ts:
// Ported from Node.js lib/internal/quic/diagnostics.js (v26.3.0).
