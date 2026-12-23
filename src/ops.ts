#!/usr/bin/env bun
/** device-ops: the operations program. Installs and keeps the machine ready (account, osquery, collector, device-query, units, updates); the acceptance tests are the program device-oat. */
import { main } from "./cli.ts";
import { withSystemPath } from "./commands/guard.ts";

if (import.meta.main) process.env["PATH"] = withSystemPath(process.env["PATH"]);
if (import.meta.main) process.exit(await main(process.argv.slice(2), "device-ops"));
