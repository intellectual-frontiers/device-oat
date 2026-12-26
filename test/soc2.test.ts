import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { querySql } from "../src/ledger/ledger.ts";
import compliance from "../src/install/compliance-pack.json";
import soc2 from "../src/install/soc2-pack.json";
import { ingestEvidence } from "../src/compliance/ingest.ts";
import { criteriaOfControl, queryCriteria, restrictedQueries } from "../src/compliance/soc2.ts";
import * as u from "../src/forensics/units.ts";

test("every query of the compliance and SOC 2 packs is evidence for at least one criterion", () => {
  for (const name of [...Object.keys(compliance.queries), ...Object.keys(soc2.queries)]) expect(queryCriteria[name]?.length ?? 0).toBeGreaterThan(0);
  for (const name of restrictedQueries) expect(Object.keys(queryCriteria)).toContain(name);
});
test("a control speaks to the criteria of its NIST families", () => {
  expect(criteriaOfControl(["AC-2", "AU-12"])).toEqual(["CC6.1", "CC6.3", "CC7.2"]);
  expect(criteriaOfControl(["ZZ-1"])).toEqual([]);
});
test("evidence goes into the ledger once, and restricted snapshots are kept apart", () => {
  const dir = mkdtempSync(join(tmpdir(), "soc2-")); const checks = join(dir, "c.jsonl"), snaps = join(dir, "s.jsonl"), db = join(dir, "ledger.db");
  const rec = (attributes: object): string => JSON.stringify({ timeUnixNano: "1766534400000000000", severityText: "INFO", body: "x", resource: {}, attributes });
  writeFileSync(checks, [rec({ event: "compliance.check", "control.id": "ssh-root-login", title: "t", "control.nist80053": ["AC-17"], "control.iso27001": ["A.8.5"], result: "pass", evidence: "no", remediation: "r", "run.id": "comply-1" }), rec({ event: "compliance.manifest" })].join("\n") + "\n");
  writeFileSync(snaps, [rec({ event: "osquery.snapshot", query: "interactive_users", "run.id": "comply-1", rows: 1, data: '[{"username":"a"}]' }), rec({ event: "osquery.snapshot", query: "password_aging", "run.id": "comply-1", rows: 1, data: '[{"username":"a"}]' })].join("\n") + "\n");
  expect(ingestEvidence(db, checks, snaps)).toEqual({ controls: 1, snapshots: 2 });
  expect(ingestEvidence(db, checks, snaps)).toEqual({ controls: 0, snapshots: 0 });
  expect(querySql(db, "select soc2 from device_controls")).toEqual([{ soc2: "CC6.1,CC6.3" }]);
  expect(querySql(db, "select count(*) as n from device_snapshots")).toEqual([{ n: 1 }]);
  expect(querySql(db, "select query_name from device_snapshots_restricted")).toEqual([{ query_name: "password_aging" }]);
});
test("the root compliance unit collects as root and ingests as the account", () => {
  expect(u.complyService).toContain("comply\n");
  expect(u.complyService).toContain("runuser -u");
  expect(u.complyService).toContain("comply-ingest");
  expect(u.complyTimer).toContain("OnCalendar=daily");
});

import { certNames } from "../src/install/tls.ts";
test("the certificate answers for the name, localhost and every IPv4 address, once each and no IPv6 one", () => {
  expect(certNames("nuc-01", ["192.168.1.111", "192.168.1.111"])).toEqual(["DNS:nuc-01", "DNS:localhost", "IP:127.0.0.1", "IP:192.168.1.111"]);
  expect(certNames("nuc-01", ["fe80::1", "2001:db8::5"])).toEqual(["DNS:nuc-01", "DNS:localhost", "IP:127.0.0.1"]);
});

import { lsblkRows, sshdRows } from "../src/compliance/extra.ts";
test("disks are rows, and only LUKS and crypt devices are encrypted", () => {
  const rows = lsblkRows(JSON.stringify({ blockdevices: [{ name: "nvme0n1", type: "disk", fstype: null, size: 100, mountpoint: null, children: [{ name: "p1", type: "part", fstype: "vfat", size: 1, mountpoint: "/boot/efi" }, { name: "p3", type: "part", fstype: "crypto_LUKS", size: 9, mountpoint: null, children: [{ name: "root", type: "crypt", fstype: "ext4", size: 9, mountpoint: "/" }] }] }] }));
  expect(rows.map((r) => `${r["name"]}:${r["encrypted"]}`)).toEqual(["nvme0n1:no", "p1:no", "p3:yes", "root:yes"]);
  expect(rows[2]?.["parent"]).toBe("nvme0n1");
  expect(lsblkRows("not json")).toEqual([]);
});
test("only the security settings of sshd -T are kept", () => {
  expect(sshdRows("port 22\npermitrootlogin without-password\nx11forwarding no\nsubsystem sftp /usr/lib/openssh/sftp-server")).toEqual([{ key: "permitrootlogin", value: "without-password" }, { key: "x11forwarding", value: "no" }]);
});
