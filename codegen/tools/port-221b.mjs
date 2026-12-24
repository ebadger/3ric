// node codegen/tools/port-221b.mjs <disk-directory> <output-directory>
// Copy BAKER to a FAT32 card, then CD BAKER and BRUN 221B0800.PRG 0800.
// The DOS 3.3 images and the generated game files stay local.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readDisk, readRom } from "./port-sevencities.mjs";
import { readDos33Image } from "./ultima2/dos33.mjs";

export const FOLDER = "BAKER";
export const PRG_NAME = "221B0800.PRG";
export const GAME_BASE = 0x64a8;
const GAME_END = 0xa915;
const disks = new Map([
  ["beb19978e09c5b3663d81d4adb1de908d6edc181f1c915fdf70582850434c4d8", "program"],
  ["478ebfd9421fbf9858e86e79f083bf96c93b1967761d482047170f68ace83fb7", "set1"],
  ["84ce85f56f4a2bf9dd635026f4eb28a8e533c2817e4287a018edca0d11432d2a", "set2"],
]);
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const source = (name) => fs.readFileSync(new URL(`../patches/${name}.s`, import.meta.url), "utf8");
const resident = assemble(source("sevencities/resident") + `
reset_entry:
        bit $C082
        jmp ($FFFC)
`);

function readSet(dir) {
  const found = {};
  for (const name of fs.readdirSync(dir).filter((s) => /\.(dsk|do)(\.gz)?$/i.test(s))) {
    const disk = readDisk(fs.readFileSync(path.join(dir, name)));
    const side = disks.get(sha(disk));
    if (!side) throw new Error(`${name}: not a supported 221B Baker Street image`);
    if (found[side]) throw new Error(`duplicate 221B ${side} disk`);
    const { files } = readDos33Image(disk);
    found[side] = Object.fromEntries(files.filter((f) => f.type === 4).map((f) => [f.name, f]));
  }
  for (const side of disks.values()) {
    if (!found[side]) throw new Error(`missing 221B ${side} disk`);
  }
  return found;
}

// records: [Apple name, FAT base, length, optional length on the second case disk].
export function buildLoader(records) {
  const rom = readRom();
  if (sha(rom) !== "ef9eb1dc647e06873f02586a8a828b8bb4b718d01cea7f2873d20541381ab204")
    throw new Error("not the 3RIC ROM bank this port targets");
  const loader = assemble(source("221b/loader"));
  const shim = assemble(source("221b/shim"));
  const { bytes: prg, org, symbols: s } = loader;
  if (org !== 0x0800 || resident.org !== 0xcf00 || resident.bytes.length > 256 ||
      shim.org !== 0xb800 || shim.bytes.length + 25 * records.length + 1 > 0x800)
    throw new Error("221B loader, resident or file table does not fit its RAM window");
  const signatures = [shim.symbols.OPEN_CD, shim.symbols.FIND, shim.symbols.OPEN_ENTRY,
    shim.symbols.READBYTE, 0xf1bb].flatMap((a) => [a & 255, a >> 8, ...rom.subarray(a, a + s.SIG_LEN)]);
  prg.set(signatures, s.SIGNATURES - org);
  prg.set(resident.bytes, s.RESIDENT_IMAGE - org);
  prg.set(shim.bytes, s.SHIM_IMAGE - org);
  let at = s.SHIM_IMAGE - org + shim.bytes.length;
  for (const [apple, base, first, second = 0] of records) {
    if (!apple.length || apple.length > 12 || !/^[A-Z0-9]{1,8}$/.test(base))
      throw new Error(`invalid 221B file name: ${apple} / ${base}`);
    if (!Number.isInteger(first) || first < 1 || first > 0xffff ||
        !Number.isInteger(second) || second < 0 || second > 0xffff)
      throw new Error(`invalid 221B file length for ${apple}`);
    prg.set(Buffer.from(apple, "ascii"), at);
    prg.set(Buffer.from(base.padEnd(8), "ascii"), at + 13);
    prg.set([first & 255, first >> 8, second & 255, second >> 8], at + 21);
    at += 25;
  }
  const game = prg.subarray(s.GAME_IMAGE - org, s.GAME_IMAGE - org + GAME_END - GAME_BASE);
  return { prg, game, shim: shim.symbols, resident: resident.symbols };
}

function installGame(program, { game, shim }) {
  let addr = GAME_BASE;
  for (const key of ["KMA1", "KMA2", "KMA3", "KMA4"]) {
    const f = program[key];
    if (f.addr !== addr) throw new Error(`unexpected ${key} load address`);
    game.set(f.data, addr - GAME_BASE);
    addr += f.len;
  }
  if (addr !== GAME_END) throw new Error("incomplete KMA image");

  const jump = (a) => [0x4c, a & 255, a >> 8];
  const call = (a) => [0x20, a & 255, a >> 8];
  function patch(pc, before, after) {
    const offset = pc - GAME_BASE;
    if (before.length !== after.length || before.some((b, i) => game[offset + i] !== b))
      throw new Error(`unexpected 221B bytes at $${pc.toString(16)}`);
    game.set(after, offset);
  }
  patch(0x6797, [0x8d, 0xea, 0x65], jump(shim.OPEN_FILE));
  patch(0x66a6, [0x2c, 0xc3, 0x65], jump(shim.READ_BYTE));
  patch(0x73d6, call(0x7847), call(shim.SELECT_SET));
  patch(0x744c, call(0x8af9), jump(0x7458)); // no flip back after case selection
  patch(0x99e6, call(0x9dcd), jump(0x9a0d)); // quiz uses the selected set
  patch(0x9dc9, call(0x9dd7), [0x60, 0xea, 0xea]); // wrong answer: case reloaded
  // Win: replace the last swap with LDX #$FF / TXS. The JMP back to setup
  // otherwise strands five return addresses on the stack on every replay.
  patch(0x9aed, call(0x9dd4), [0xa2, 0xff, 0x9a]);

  patch(0x725a, [0xa2, 0, 0x20], jump(0x7278)); // digital: no paddle calibration
  patch(0xa6ff, [0xa2, 0, 0xbd], jump(shim.JOYSTICK));
  for (const pc of [0x76a4, 0x902b, 0xa742]) {
    const [a, b] = pc === 0x902b ? [0x62, 0x61] : [0x61, 0x62];
    patch(pc, [0xad, a, 0xc0, 0x0d, b, 0xc0], [...call(shim.BUTTONS), 0xea, 0xea, 0xea]);
  }
  for (const pc of [0x8268, 0x92c1]) patch(pc, [0x2c, 0x62, 0xc0], [0x2c, 0xfe, 0xa6]);
}

// The decompressor maps offsets $0000-$2FFF to bank 2, $3000-$3FFF to
// bank 1, then $4000+ to $A980+. Move whole compressed tiles, including
// the two that straddle a bank boundary, before installing RAM vectors.
export function prepareBoard(files) {
  const data = Buffer.concat([files.BAKER1, files.BAKER2, files.BAKER3]);
  const table = Buffer.from(files.BAKERTBL);
  const extra = [];
  let next = data.length;
  for (const [start, end] of [[0xffe, 0x100a], [0x2fed, 0x2ffc], [0x2ffc, 0x3007], [0x3ff4, 0x4001]]) {
    for (let i = 0; i < table.length; i += 2) {
      if (table.readUInt16LE(i) === start) table.writeUInt16LE(next, i);
    }
    extra.push(data.subarray(start, end));
    next += end - start;
  }
  files.BAKERTBL = table;
  files.BAKER3 = Buffer.concat([files.BAKER3, ...extra]);
  if (0xa980 + files.BAKER3.length > 0xb800) throw new Error("board overlaps the 221B SD shim");
  files.BAKER1[0xfff] = 0x5a;
  files.BAKER2[0xfff] = 0xa5;
  const r = resident.symbols;
  const vectors = [r.NMI_ENTRY, r.RESET_ENTRY, r.IRQ_ENTRY];
  files.BAKER1.set(vectors.flatMap((a) => [a & 255, a >> 8]), 0x2ffa);
}

function setupText(bytes) {
  const text = Buffer.from(bytes).toString("ascii");
  const start = text.indexOf("*30 "), end = text.indexOf("*31 ", start);
  if (start < 0 || end <= start) throw new Error("missing 221B disk prompt");
  const prompt = "*30 $7H$56V Choose case set: 1 or 2\r* $5H$80V RETURN = 1    ESC = setup\r* $14H$104V Set: @\r";
  return Buffer.concat([bytes.subarray(0, start), Buffer.from(prompt), bytes.subarray(end)]);
}

export function buildFolder(dir) {
  const { program, set1, set2 } = readSet(dir);
  const files = {};
  const names = {
    "ASCII.SET": "ASCII", "TITLE:SCREEN": "TITLE", "PATH 221B": "PATH",
    "BAKER.1": "BAKER1", "BAKER.2": "BAKER2", "BAKER.3": "BAKER3", "BAKER.TBL": "BAKERTBL",
    "SETUP:TEXT.S": "SETUP", MUSIC: "MUSIC", ICONS: "ICONS", PLAYERS: "PLAYERS",
  };
  for (const c of "0123456789ABCDE") names[`IPIC${c}`] = `IPIC${c}`;
  for (const [name, base] of Object.entries(names)) files[base] = program[name].data;
  files.SETUP = setupText(files.SETUP);
  prepareBoard(files);
  const records = Object.entries(names).map(([name, base]) => [name, base, files[base].length]);

  const cases = { CASE1IDX: "INDEX", "CASE:TEXT.S": "MENU" };
  for (let i = 1; i <= 8; i++) {
    cases[`CASES${i}`] = `CASES${i}`;
    cases[`QUIZ${i}`] = `QUIZ${i}`;
  }
  for (const [name, base] of Object.entries(cases)) {
    files[`${base}.1`] = set1[name].data;
    files[`${base}.2`] = set2[name].data;
    records.push([name, base, set1[name].len, set2[name].len]);
  }
  const loader = buildLoader(records);
  installGame(program, loader);
  return { [PRG_NAME]: loader.prg, ...files };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [disksDir, out] = process.argv.slice(2);
  if (!disksDir || !out) {
    console.error("usage: node codegen/tools/port-221b.mjs <disk-directory> <output-directory>");
    process.exit(2);
  }
  const target = path.join(out, FOLDER);
  if (fs.existsSync(target)) throw new Error(`${target} already exists; choose a new output directory`);
  const files = buildFolder(disksDir);
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(target);
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(target, name), data);
  console.log(`Wrote ${target}. Copy BAKER to the SD card, then CD BAKER and BRUN ${PRG_NAME} 0800.`);
}
