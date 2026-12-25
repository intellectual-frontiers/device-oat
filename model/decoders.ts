import type { DecoderEntry } from "./schema.ts";

/** Every exported decode*, parse* and load* function of src/, and the properties that test it. `bun run decoders` holds this list to the code and to the tests. */
export const decoders: readonly DecoderEntry[] = [
  { name: "object", module: "src/core/decode.ts", properties: [{ id: "prop-combinators-round-trip", kind: "round-trip" }, { id: "prop-combinators-refuse-wrong-shape", kind: "total" }] },
  { name: "parseArgs", module: "src/cli.ts", properties: [{ id: "prop-parse-args-total", kind: "total" }] },
  { name: "parseMailConf", module: "src/mail/mail.ts", properties: [{ id: "prop-mail-conf-round-trip", kind: "round-trip" }, { id: "prop-mail-conf-total", kind: "total" }] },
  { name: "parseFleetMessage", module: "src/mail/fleet-message.ts", properties: [{ id: "prop-fleet-message-round-trip", kind: "round-trip" }, { id: "prop-fleet-message-total", kind: "total" }] },
  { name: "decodeSmart", module: "src/collect/smart.ts", properties: [{ id: "prop-smart-total", kind: "total" }] },
  { name: "decodeRows", module: "src/osq/query.ts", properties: [{ id: "prop-rows-round-trip", kind: "round-trip" }, { id: "prop-rows-total", kind: "total" }] },
  { name: "parseDimms", module: "src/collect/inventory.ts", properties: [{ id: "prop-dimms-total", kind: "total" }] },
  { name: "loadConfig", module: "src/core/config.ts", properties: [{ id: "prop-config-round-trip", kind: "round-trip" }, { id: "prop-config-total", kind: "total" }] },
  { name: "decodeState", module: "src/run/state.ts", properties: [{ id: "prop-state-round-trip", kind: "round-trip" }, { id: "prop-state-total", kind: "total" }] },
  { name: "loadState", module: "src/run/state.ts", properties: [{ id: "prop-state-round-trip", kind: "round-trip" }, { id: "prop-state-total", kind: "total" }] },
  { name: "parseFwupd", module: "src/commands/firmware.ts", properties: [{ id: "prop-fwupd-total", kind: "total" }] },
  { name: "decodeRelease", module: "src/update/manifest.ts", properties: [{ id: "prop-release-total", kind: "total" }] },
  { name: "parseAnnouncement", module: "src/install/dbaccess.ts", properties: [{ id: "prop-device-query-record-round-trip", kind: "round-trip" }, { id: "prop-device-query-record-total", kind: "total" }] },
  { name: "parseDbAccess", module: "src/install/dbaccess.ts", properties: [{ id: "prop-device-query-record-round-trip", kind: "round-trip" }, { id: "prop-device-query-record-total", kind: "total" }] },
  { name: "parseDeviceStatus", module: "src/install/status.ts", properties: [{ id: "prop-device-status-round-trip", kind: "round-trip" }, { id: "prop-device-status-total", kind: "total" }] },
  { name: "parseComplianceReport", module: "src/compliance/report.ts", properties: [{ id: "prop-estate-records-round-trip", kind: "round-trip" }, { id: "prop-estate-records-total", kind: "total" }] },
  { name: "parseCertificateRotated", module: "src/install/rotate.ts", properties: [{ id: "prop-estate-records-round-trip", kind: "round-trip" }, { id: "prop-estate-records-total", kind: "total" }] },
  { name: "parseEnrollment", module: "src/install/enroll.ts", properties: [{ id: "prop-estate-records-round-trip", kind: "round-trip" }, { id: "prop-estate-records-total", kind: "total" }] },
  { name: "parseDeviceView", module: "src/ledger/views.ts", properties: [{ id: "prop-estate-records-round-trip", kind: "round-trip" }, { id: "prop-estate-records-total", kind: "total" }] },
  { name: "loadViews", module: "src/ledger/views.ts", properties: [{ id: "prop-estate-records-total", kind: "total" }] },
  { name: "parseReadinessChange", module: "src/readiness/report.ts", properties: [{ id: "prop-readiness-round-trip", kind: "round-trip" }, { id: "prop-readiness-total", kind: "total" }] },
  { name: "parseReadinessStore", module: "src/readiness/store.ts", properties: [{ id: "prop-readiness-round-trip", kind: "round-trip" }, { id: "prop-readiness-total", kind: "total" }] },
  { name: "parseAuthLine", module: "src/security/logins.ts", properties: [{ id: "prop-auth-line-total", kind: "total" }] },
];
