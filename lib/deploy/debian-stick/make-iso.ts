// Builds the installer image: an official Debian 13 netinst ISO plus the preseed and device-ops-bootstrap.sh.
// Usage: bun make-iso.ts --iso debian-13-netinst.iso --sha512 <hex> --out device-ops-debian-13.iso [--mail-conf FILE] [--authorized-keys FILE] [--relay HOST:PORT] [--label VOLUME_NAME] [--mail-to ADDRESS] [--hostname NAME] [--operator s-NAME --operator-keys FILE]
// Writing the result to a USB stick is a separate, deliberate step (`sudo dd`, Rufus or balenaEtcher).
import { $ } from "bun";
import { mkdtemp, readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

const here: string = dirname(new URL(import.meta.url).pathname);

const arg = (name: string): string | null => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? null : (process.argv[i + 1] ?? null);
};

const iso = arg("iso"), sha = arg("sha512"), out = arg("out"), mailConf = arg("mail-conf"), authorizedKeys = arg("authorized-keys"), relay = arg("relay"), operator = arg("operator"), label = arg("label") ?? "DEVICE_OPS", mailTo = arg("mail-to"), hostName = arg("hostname"), operatorKeys = arg("operator-keys");
if (iso === null || sha === null || out === null) { console.error("usage: bun make-iso.ts --iso FILE --sha512 HEX --out FILE [--mail-conf FILE] [--authorized-keys FILE] [--relay HOST:PORT]"); process.exit(64); }

const digest = createHash("sha512").update(new Uint8Array(await readFile(iso))).digest("hex");
if (digest !== sha.toLowerCase()) { console.error("the ISO does not match the given sha512"); process.exit(1); }

const work = await mkdtemp(join(tmpdir(), "device-ops-iso-"));
const hash = (await $`openssl passwd -6 changeme`.text()).trim();
const preseed = (await readFile(join(here, "preseed.cfg"), "utf8")).replaceAll("\r", "").replaceAll("__ROOT_HASH__", hash).replaceAll("__PRIME_HASH__", hash);

const tree = join(work, "tree");
await $`xorriso -osirrox on -indev ${iso} -extract / ${tree}`.quiet();
await $`chmod -R u+w ${tree}`;
await mkdir(join(tree, "device-ops"), { recursive: true });
await writeFile(join(tree, "device-ops", "device-ops-bootstrap.sh"), (await readFile(join(here, "device-ops-bootstrap.sh"), "utf8")).replaceAll("\r", ""));   // LF only, whatever the checkout did
for (const f of ["first-boot-mail.sh", "first-boot.sh", "first-boot.service"]) await writeFile(join(tree, "device-ops", f), (await readFile(join(here, f), "utf8")).replaceAll("\r", ""));   // the first-boot mail, before any bootstrap
if (mailTo !== null) await writeFile(join(tree, "device-ops", "mail-to"), `${mailTo}\n`);   // who the first-boot mail goes to
if (hostName !== null) await writeFile(join(tree, "device-ops", "hostname"), `${hostName}\n`);   // overrides the name the install computes from the hardware
if (mailConf !== null) await copyFile(mailConf, join(tree, "device-ops", "mail.conf"));
if (relay !== null) await writeFile(join(tree, "device-ops", "relay"), `${relay}\n`);   // the mail relay of the site that builds the stick
if (operator !== null && operatorKeys !== null) {   // a key-only login with sudo, made by the bootstrap; public keys only
  await writeFile(join(tree, "device-ops", "operator"), `${operator}\n`);
  await writeFile(join(tree, "device-ops", "operator.keys"), (await readFile(operatorKeys, "utf8")).replaceAll("\r", ""));
}
if (authorizedKeys !== null) await writeFile(join(tree, "device-ops", "authorized_keys"), (await readFile(authorizedKeys, "utf8")).replaceAll("\r", ""));   // public keys only

// The preseed goes into the installer's initrd (a gzip'd cpio archive appended to the original).
const rd = join(work, "rd"); await mkdir(rd);
await writeFile(join(rd, "preseed.cfg"), preseed);
await writeFile(join(rd, "device-name.sh"), (await readFile(join(here, "device-name.sh"), "utf8")).replaceAll("\r", ""));   // the installer computes the host name with it
const extra = join(work, "preseed.cpio.gz");
await $`sh -c ${`cd ${rd} && printf "preseed.cfg\\ndevice-name.sh\\n" | cpio -o -H newc | gzip -9 > ${extra}`}`.quiet();
for (const sub of [["install.amd", "initrd.gz"], ["install.amd", "gtk", "initrd.gz"]]) {   // the text and the graphical installer each load their own initrd
  const initrd = join(tree, ...sub);
  await writeFile(initrd, Buffer.concat([await readFile(initrd), await readFile(extra)]));
}

// Boot unattended: add the preseed parameters to the kernel lines.
for (const file of ["boot/grub/grub.cfg", "isolinux/txt.cfg", "isolinux/adtxt.cfg"]) {
  const path = join(tree, file);
  const text = await readFile(path, "utf8").catch(() => null);
  if (text === null) continue;
  await writeFile(path, text.replace(/(vmlinuz[^\n]*?)(\s+---|\s+--)/g, "$1 auto=true priority=critical preseed/file=/preseed.cfg$2"));
}
await $`xorriso -as mkisofs -r -V ${label} -o ${out} -J -joliet-long -isohybrid-mbr /usr/lib/ISOLINUX/isohdpfx.bin -b isolinux/isolinux.bin -c isolinux/boot.cat -boot-load-size 4 -boot-info-table -no-emul-boot -eltorito-alt-boot -e boot/grub/efi.img -no-emul-boot -isohybrid-gpt-basdat ${tree}`.quiet();
console.log(`wrote ${out}`);
