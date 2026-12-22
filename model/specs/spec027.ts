import type { Spec } from "../schema.ts";

/** Requirement ids of spec 027. The spec must have exactly these. PLAN ONLY: nothing is built yet. */
export type Spec027Requirements =
  | "027-FR-001"
  | "027-FR-002"
  | "027-FR-003"
  | "027-FR-004"
  | "027-FR-005"
  | "027-FR-006"
  | "027-FR-007"
  | "027-FR-008"
  | "027-FR-009"
  | "027-FR-010";

export const spec027: Spec<Spec027Requirements> = {
  number: "027",
  slug: "adoption-by-mail",
  title: "Adoption by mail: a box that knows only SMTP, adopted by any operator, more than once (PLAN, not built)",
  ownersWords: [
    { date: "2026-12-22", words: "no, the device does not know anything other than SMTP and sends the email and then whenever the operator who wants to \"adopt\" it can do so using that key, etc.\n\nthe adoption process can manage content in `s-device-ops` user using $XDG and adoption could be done more than once for more than one network/boundary/etc." },
    { date: "2026-12-22", words: "Allow: a single-use, expiring adopt key may be sent in the ADOPT ME email (owner's tap on the decision card, 2026-12-22)." },
  ],
  blocks: [
    { kind: "paragraph", text: "Plan only. It builds on spec 024 (adopt, don't sign) and spec 025 (XDG). Recommended release: v0.37, not v0.36: it touches the installer, the sshd forced commands, sudoers, login-watch and the mails, and v0.36 is in test. Sticks written with `-WatchKey` and `-OpsKey` keep working in v0.36 and become the `stick` adoption record later." },
    { kind: "paragraph", text: "Flow: install, then mail ADOPT ME to the fleet inbox, then any operator who gets it runs `ssh -i adopt.key s-device-ops@<box> adopt <label> <boundary> <scope> < my.pub`, the box writes an adoption record, revokes the adopt key and mails ADOPTED." },
  ],
  requirements: {
    "027-FR-001": { text: "A box knows nothing about operators or servers except how to send mail (the SMTP relay on the stick). At install it generates ONE adopt key pair on the box and mails the fleet inbox an ADOPT ME message: hostname, hardware name, addresses (default-route address first), the SSH host key fingerprints, the adopt private key, the expiry time and the one command that adopts it. No box-side mail reading, no certificate authority, no signing, no server to register with." },
    "027-FR-002": { text: "The adopt key opens exactly one door: it is listed in s-device-ops' authorized keys with a forced command `oat-adopt` that accepts only the verb `adopt` (label, boundary, scope as arguments, the operator's PUBLIC key on stdin) and nothing else: no shell, no other verb, no port forwarding, no sudo. Source address restricted (`from=`) to the box's own network unless the operator widens it." },
    "027-FR-003": { text: "The adopt key is single use and short lived: it is revoked when an adoption succeeds, and it expires after 14 days by default (`ops adopt-open --uses N --days D` changes both). An expired or used key is removed from authorized keys; the box mails ADOPTION EXPIRED once. The box then stays closed to new adoptions until an existing operator, or someone at the console with sudo, runs `ops adopt-open`, which generates a fresh adopt key, revokes the old one and re-mails." },
    "027-FR-004": { text: "An adoption is a typed record, one file per adoption, in s-device-ops' XDG configuration: `$XDG_CONFIG_HOME/device-oat/adoptions/<label>.json` with label, boundary (a free text name plus an optional CIDR the operator may log in from), scope (`ops`, `watch` or `both`), the operator's public key and its fingerprint, update policy (`manual`, `auto` or `none`), created time and the adopt event it came from. Before spec 025 lands the same directory is `/var/device-oat/adoptions`. The format is decoded by a typed decoder; a malformed record is ignored and reported, never trusted." },
    "027-FR-005": { text: "Adoption can happen more than once, for several networks or boundaries, and every adoption is independent: `ops adopt-list` shows all, `ops adopt-remove <label>` removes one without touching the others, and `ops adopt-open` makes room for the next. The set of keys the box accepts is always exactly the set of records; removing the last record leaves the box unadopted (and re-opens adoption with a mail)." },
    "027-FR-006": { text: "Records are the only source of operator logins. A root-run step renders them into root-owned authorized-keys files that sshd reads (`s-device-ops`: forced command `oat-ops`, one line per `ops`/`both` record with its `from=` boundary; `s-device-oat`: forced command `oat-watch`, one line per `watch`/`both` record). The account itself can edit its records but cannot make sshd read anything else, and no record gives more than its scope." },
    "027-FR-007": { text: "Logins map to adoptions: login mails and `device-oat logins` name the adoption (label and boundary) by looking up the key fingerprint sshd logged, so a mail says \"s-device-ops, adopted as 'lab-ops' (office network)\" instead of only an address. A login with a key that matches no record cannot happen; one that fails is mailed as before." },
    "027-FR-008": { text: "The update policy follows the records: the box self-updates automatically only if every record says `auto`; any `manual` record keeps the whole box manual; a box with no records does not update itself and mails UPDATE AVAILABLE. This replaces the stick's single `adopt` file; keys given on the stick (`-WatchKey`, `-OpsKey`) become records labelled `stick` so existing sticks keep working." },
    "027-FR-009": { text: "Every adoption event is mailed and logged: ADOPTED (label, boundary, scope, fingerprint, source address), ADOPT FAILED (wrong verb, bad key, expired), ADOPTION REMOVED, ADOPTION OPENED. The adopt private key appears only in the first mail: the outbox, logs, ledger, reports and `device-oat bundle` store that mail with the key block replaced by its fingerprint." },
    "027-FR-010": { text: "RISKS, stated plainly: (1) whoever can read the ADOPT ME mail can adopt the box while the adopt key is live, so the fleet inbox is the trust anchor; mitigations are single use, 14 day expiry, source network restriction, an ADOPTED mail that makes a hijack visible, and the host key fingerprint in the mail so an operator can detect a man in the middle. (2) A mailed private key is a secret in an email: it is limited to one door, to one box, and for a short time, and never reaches a repository or a log (FR-009). (3) A box nobody adopts stays open until expiry. (4) A compromised inbox can adopt new boxes but cannot touch boxes that are already adopted, because a used key is gone." },
  },
};
