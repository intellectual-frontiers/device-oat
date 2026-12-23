/** The account that everything of device-ops lives in. The default is `s-device-ops` with its own group and a home under /home; `device-ops install --account NAME [--group G] [--home DIR]` picks another and records the choice in /etc/device-ops/account, which every later run reads. */
import { readFileSync } from "node:fs";
import { err, ok, type Result } from "./result.ts";

export interface Account { readonly name: string; readonly group: string; readonly home: string }

export const DEFAULT_ACCOUNT: Account = { name: "s-device-ops", group: "s-device-ops", home: "/home/s-device-ops" };
export const ACCOUNT_FILE = "/etc/device-ops/account";

/** An account is acceptable when its names are plain user and group names and its home is an absolute path with nothing a shell or a sudoers file could read as more. */
export const checkAccount = (a: Account): Result<Account, string> => {
  const plain = /^[a-z_][a-z0-9_-]{0,31}$/;
  if (!plain.test(a.name)) return err(`the account name "${a.name}" is not a plain user name`);
  if (!plain.test(a.group)) return err(`the group name "${a.group}" is not a plain group name`);
  if (!/^\/[A-Za-z0-9_./-]+$/.test(a.home) || a.home.includes("..") || a.home === "/") return err(`the home "${a.home}" is not a plain absolute path`);
  return ok(a);
};

export const accountText = (a: Account): string => `# the account of device-ops (written by \`device-ops install\`)\nname=${a.name}\ngroup=${a.group}\nhome=${a.home}\n`;

/** Reads the account file; a missing or unusable file is the default account. */
export const accountFromFile = (file: string = process.env["DEVICE_OPS_ACCOUNT_FILE"] ?? ACCOUNT_FILE): Account => {
  try {
    const kv: Record<string, string> = {};
    for (const line of readFileSync(file, "utf8").split("\n")) { const m = /^\s*([a-z]+)\s*=\s*(.*?)\s*$/.exec(line); if (m?.[1] !== undefined && m[2] !== undefined) kv[m[1]] = m[2]; }
    const name = kv["name"] ?? DEFAULT_ACCOUNT.name;
    const checked = checkAccount({ name, group: kv["group"] ?? name, home: kv["home"] ?? `/home/${name}` });
    return checked.tag === "ok" ? checked.value : DEFAULT_ACCOUNT;
  } catch { return DEFAULT_ACCOUNT; }
};

export const account: Account = accountFromFile();
