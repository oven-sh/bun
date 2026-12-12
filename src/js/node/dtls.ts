// Hardcoded module "node:dtls"
const {
  connect,
  createSecureContext,
  listen,
  DTLSEndpoint,
  DTLSSecureContext,
  DTLSSession,
} = require("internal/dtls/dtls");

require("internal/shared").emitExperimentalWarning("dtls");

export default {
  connect,
  createSecureContext,
  listen,
  DTLSEndpoint,
  DTLSSecureContext,
  DTLSSession,
};
