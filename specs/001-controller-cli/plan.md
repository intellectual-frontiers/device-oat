# Implementation Plan: Controller CLI

**Spec**: [spec.md](spec.md) | **Date**: 2026-12-20

## Summary
A single Bun binary, `device-oat`, built from strictly typed TypeScript. Pure core (domain, evaluate, thermal policy, decoders) with thin I/O edges (collectors, runners, mail, OTLP).

## Technical Context
**Language**: TypeScript 7.1+ (native compiler, `tsc --noEmit`). **Runtime**: Bun 1.4+. **Dependencies**: none at run time (Bun built-ins); dev: `typescript`, `@types/bun`. **Testing**: `bun test`. **Target**: Debian 13 amd64, `bun build --compile` to `/opt/device-oat/bin/device-oat`. **External tools**: smartctl, nvme, dmidecode, lscpu, lsblk, lspci, memtester, stress-ng, stressapptest, fio.

## Constitution Check
I permanent: paths in FR-008. II safe: role classification and serial confirmation. III types: tsconfig strict flags, decoders, `Result`. IV telemetry: spec 002. V: spec 003/004 screens. VI tests: `test/`. VII no secrets: mail.conf 0600. VIII honest: Outcome sum type. **Pass.**

## Project Structure
```
src/core      result, brand, decode, exec, paths
src/domain    types (sum types)
src/collect   inventory, smart (read-only)
src/evaluate  verdict (pure)
src/thermal   policy (pure state machine), sensors (sysfs)
src/otel      emit (OTLP/HTTP JSON)
src/mail      cloudflare + smtp
src/commands  interrogate, test, wipe-test, render
src/cli.ts    typed argument parsing and dispatch
test/         unit tests (no hardware needed)
```
