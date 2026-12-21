import { expect, test } from "bun:test";
import { mailHost } from "../src/commands/firstboot.ts";
import { firstReal, cpuToken, hostnameBase, normaliseHostname, suggestHostname } from "../src/install/hostname.ts";

test("cpu tokens", () => {
  expect(cpuToken("AMD Ryzen 7 4800U with Radeon Graphics")).toBe("4800u");
  expect(cpuToken("Intel(R) Core(TM) i7-8559U CPU @ 2.70GHz")).toBe("8559u");
  expect(cpuToken("QEMU Virtual CPU")).toBe("");
});
test("suggestions", () => {
  expect(suggestHostname({ vendor: "ASRock", product: "4X4 BOX-4800U", board: "", cpu: "AMD Ryzen 7 4800U" })).toBe("asrock4x4-4800u-01");
  expect(suggestHostname({ vendor: "ASRock", product: "To Be Filled By O.E.M.", board: "4X4", cpu: "AMD Ryzen 7 4800U with Radeon Graphics" })).toBe("asrock4x4-4800u-01");
  expect(suggestHostname({ vendor: "Intel(R) Client Systems", product: "NUC8i7BEH", board: "NUC8BEB", cpu: "Intel(R) Core(TM) i7-8559U CPU @ 2.70GHz" }, 2)).toBe("intelnuc8i7beh-8559u-02");
  expect(suggestHostname({ vendor: "Microsoft Corporation", product: "Virtual Machine", board: "", cpu: "" })).toBe("microsoftvirtualmachine-01");
  expect(hostnameBase({ vendor: "", product: "", board: "", cpu: "" })).toBe("device");
});
test("placeholders and vendor fallback", () => {
  expect(firstReal("To Be Filled By O.E.M.", "ASRock")).toBe("ASRock");
  expect(firstReal("", "Default string")).toBe("");
  expect(suggestHostname({ vendor: firstReal("To Be Filled By O.E.M.", "ASRock"), product: "4X4 BOX-4800U", board: "4X4-4000", cpu: "AMD Ryzen 7 4800U with Radeon Graphics" })).toBe("asrock4x4-4800u-01");
});
test("relay host from mail.conf", () => { expect(mailHost("A=1\nSMTP_URL=smtp://smtp.fcr.erga.fyi:25\n")).toBe("smtp.fcr.erga.fyi"); expect(mailHost("CF_ACCOUNT_ID=x")).toBe(""); expect(mailHost(null)).toBe(""); });
test("validation", () => {
  expect(normaliseHostname(" Box-01 ")).toBe("box-01");
  expect(normaliseHostname("-bad")).toBeNull();
  expect(normaliseHostname("a b")).toBeNull();
  expect(normaliseHostname("x".repeat(64))).toBeNull();
});
