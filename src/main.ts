#!/usr/bin/env bun
/** device-ops: the one program. Sets up and keeps a machine ready (account, osquery, collector, device-query, units, upgrades) and runs its operational acceptance tests as `device-ops oat <command>`. */
import { main } from "./cli.ts";
import { withSystemPath } from "./commands/guard.ts";

if (import.meta.main) process.env["PATH"] = withSystemPath(process.env["PATH"]);
if (import.meta.main) process.exit(await main(process.argv.slice(2)));
