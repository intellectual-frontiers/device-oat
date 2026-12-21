import { expect, test } from "bun:test";
import { biosLine, factAttributes, renderFacts, type FirmwareFacts } from "../src/collect/firmware-facts.ts";
import { overlayYaml } from "../src/otel/forward.ts";

const nuc: FirmwareFacts = { biosVendor: "Intel Corp.", biosVersion: "BECFL357.86A.0089", biosDate: "06/2021", system: "Intel(R) Client Systems NUC8i7BEH", board: "Intel Corporation NUC8BEB J72688-304", microcode: "0xf6", ec: "", drives: [{ device: "nvme0", model: "WDS100T2X0C-00L350", firmware: "111110WD" }] };

test("firmware facts render with BIOS version and date, board, microcode and drive firmware (021-FR-001)", () => {
  expect(biosLine(nuc)).toBe("BECFL357.86A.0089 (06/2021), Intel Corp.");
  const t = renderFacts(nuc);
  for (const need of ["BECFL357.86A.0089", "06/2021", "NUC8BEB", "0xf6", "WDS100T2X0C-00L350", "111110WD", "fwupd"]) expect(t).toContain(need);
});

test("firmware facts become telemetry resource attributes, empty values left out (021-FR-002)", () => {
  const a = factAttributes(nuc);
  expect(a["device.bios.version"]).toBe("BECFL357.86A.0089");
  expect(a["device.bios.date"]).toBe("06/2021");
  expect(a["device.drive.nvme0.firmware"]).toBe("111110WD");
  expect("device.ec.firmware" in a).toBe(false);
  expect(overlayYaml(null, a)).toContain("device.bios.version");
});

test("an unknown BIOS is stated as unknown, never invented", () => {
  const none: FirmwareFacts = { biosVendor: "", biosVersion: "", biosDate: "", system: "", board: "", microcode: "", ec: "", drives: [] };
  expect(biosLine(none)).toBe("");
  expect(renderFacts(none)).toContain("BIOS / UEFI:  unknown");
});
