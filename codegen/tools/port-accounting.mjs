// Teach Yourself Essentials of Accounting: local ProDOS -> 3RIC DOS conversion.
// Unzip the four owner-supplied disks, then:
//   node codegen/tools/port-accounting.mjs <disk-directory> <output-directory>
// Copy ACCT to the card. CD ACCT, then BRUN ACCT0800.PRG 0800.
// Neither the images nor the generated course belong in the repository.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";
import { applyPatches, checkSymbols } from "./port-pitstop.mjs";
import { readProdosImage } from "./ultima5/prodos.mjs";

const disks = [
  "b835c1955f224beec5c8107aa8505197d410dedcf1b5233e4e0c92135757b9d4",
  "c6e73dad3e46ee3f3bf656c68f4389f59981482606c10045433654f34d7b44bc",
  "1f609a6eaf03cdfbe7cd91e9af49827bcb02024468b2d5a8e08f3be661abad1a",
  "67efaec14e4a4f0d655f7ead835d7904961664dafb8414050b103cbf1645ae4b",
];
const entry = 0x0800, engine = 0x0d80;
const jump = (addr) => [0x4c, addr & 255, addr >> 8];
const call = (addr) => [0x20, addr & 255, addr >> 8];

function patchEngine(data, s) {
  return applyPatches(data, engine, [
    { at: 0x0dfb, before: [0x8a, 0x48, 0xa2], after: jump(s.LOAD_FILE), why: "ProDOS file request" },
    { at: 0x0da1, before: call(0x0ea0), after: [0xea, 0xea, 0xea], why: "MENU already cached" },
    { at: 0x0ec6, before: call(0x0f3b), after: jump(s.SELECT_PART), why: "new top-level lesson" },
    { at: 0x0eef, before: [0xa9, 0x20, 0x8d], after: jump(0x0f20), why: "Q already at $4000" },
    { at: 0x1046, before: call(0x0ea0), after: call(s.QUESTION_PAGE), why: "next Q page" },
    { at: 0x1336, before: call(0x0ea0), after: call(s.QUESTION_PAGE), why: "resume Q after S" },
    { at: 0x151b, before: call(0x0ea0), after: call(s.MENU_COPY), why: "restore MENU" },
    { at: 0x1e5d, before: [0x84, 0x1f, 0x48], after: jump(s.CELL), why: "80-column read/write" },
    { at: 0x1e3b, before: [0x49, 0x40], after: [0x80, 0x07], why: "inverse toggles bit 7 only" },
    { at: 0x1a8f, before: [0xac, 0x7b, 0x05], after: jump(s.INPUT), why: "keyboard and viewport" },
    { at: 0x1efd, before: [0xa2, 0, 0x8e], after: jump(s.TITLE), why: "show credits until a key" },
    { at: 0x1b09, before: call(0x0fe7), after: jump(s.QUIT), why: "DOS instead of floppy reboot" },
    { at: 0x1bd7, before: [0x48, 0x20, 0xe7], after: jump(s.ENGINE_ERROR), why: "visible course errors" },
  ]);
}

// Each record holds a padded name, exact length and destination page. These
// bounds keep the largest Q file below MENU, and S/K/FIRST below the Q cache.
export function buildGlue(files) {
  const records = [];
  for (const [name, data] of Object.entries(files)) {
    if (!/^(MENU|FIRST|[QSK]\d{1,3})$/.test(name)) throw new Error(`unexpected course file ${name}`);
    const [page, limit] = name === "MENU" ? [0xb2, 0x300] :
      name.startsWith("Q") ? [0x40, 0x7200] : [0x30, 0x1000];
    if (!data.length || data.length > limit) throw new Error(`${name}: invalid size ${data.length}`);
    records.push(...Buffer.from(name.padEnd(5)), data.length & 255, data.length >> 8, page);
  }
  const source = fs.readFileSync(new URL("../patches/accounting/adapter.s", import.meta.url), "utf8");
  const glue = assemble(checkSymbols(`${source}\nfiles: .byte ${[...records, 0].join(",")}\n`));
  if (glue.org !== 0x2300 || glue.org + glue.bytes.length > 0x3000) throw new Error("adapter overlaps course buffers");
  return glue;
}

export function buildProgram(accy, glue) {
  const prg = Buffer.alloc(glue.org + glue.bytes.length - entry);
  prg.set(jump(glue.symbols.START));
  prg.set(patchEngine(accy, glue.symbols), engine - entry);
  prg.set(glue.bytes, glue.org - entry);
  return prg;
}

export function buildFolder(dir) {
  const images = new Map();
  for (const name of fs.readdirSync(dir).filter(n => /\.dsk$/i.test(n))) {
    const image = fs.readFileSync(path.join(dir, name));
    const index = disks.indexOf(crypto.createHash("sha256").update(image).digest("hex"));
    if (index < 0) throw new Error(`${name}: not a supported accounting disk`);
    if (images.has(index)) throw new Error(`duplicate ACC${index + 1} disk`);
    images.set(index, image);
  }
  const files = {};
  let accy;
  for (const i of disks.keys()) {
    if (!images.has(i)) throw new Error(`missing ACC${i + 1} disk`);
    for (const file of readProdosImage(images.get(i)).files) {
      if (file.type !== 6) continue; // no ProDOS, BASIC.SYSTEM or STARTUP
      if (file.name === "ACCY") accy = file.data;
      else files[file.name] = file.data;
    }
  }
  return { "ACCT0800.PRG": buildProgram(accy, buildGlue(files)), ...files };
}

export function writeFolder(out, files) {
  fs.mkdirSync(out, { recursive: true });
  const folder = path.join(out, "ACCT");
  fs.mkdirSync(folder);
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), bytes, { flag: "wx" });
  return folder;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, out] = process.argv.slice(2);
  if (!dir || !out) throw new Error("usage: node port-accounting.mjs <disk-directory> <output-directory>");
  console.log(writeFolder(out, buildFolder(dir)));
  console.log("CD ACCT\nBRUN ACCT0800.PRG 0800");
}
