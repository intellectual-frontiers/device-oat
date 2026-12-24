/**
 * Rotating the reader login of device-query (spec 032 FR-006): a new random password goes into pgdbp.env in place of the old one, nothing else in the file changes. The verb that uses it restarts the service and prints the new typed login; the password is never mailed.
 *
 * @module
 */
import { randomBytes } from "node:crypto";
import { err, ok, type Result } from "../core/result.ts";

export const newReaderPassword = (): string => randomBytes(24).toString("hex");

/** Pure: the text of pgdbp.env with the reader password replaced. Refuses a file that has no reader password line, so a rotation can never create a half-made login. */
// @satisfies 032-FR-006
export const withReaderPassword = (envText: string, password: string): Result<string, string> => {
  if (!/^DEVICE_PGDBP_PASSWORD=.+$/m.test(envText)) return err("pgdbp.env has no reader password line; run `ensure` first");
  if (!/^[0-9a-f]{32,}$/.test(password)) return err("the new password must be at least 32 hex digits");
  return ok(envText.replace(/^DEVICE_PGDBP_PASSWORD=.*$/m, `DEVICE_PGDBP_PASSWORD=${password}`));
};
