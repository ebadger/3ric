// node codegen/tools/port-baddudes.mjs <Front.DSK> <Back.DSK> <output-dir>
// Copy BADDUDES to a FAT32 card. CD BADDUDES, then BRUN DUDE0800.PRG 0800.
// The source disks and generated game are local only.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assemble } from "./asm6502.mjs";
import { readDos33Image } from "./ultima2/dos33.mjs";
import { applyPatches, checkSymbols } from "./port-dirtbike.mjs";

const patches = fileURLToPath(new URL("../patches/", import.meta.url));
const FRONT = "59b158efa9b0cdb8fb6ae12aa43c56c102ee8871436a324cd179d1671c285003";
const BACK = "a3423ce5093ce9a1d97f6883700180c8cc9cdab247a9815a661baaccdbc5513b";
const ROM = "fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435";
export const FOLDER = "BADDUDES";
export const PRG = "DUDE0800.PRG";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const range = n => Array.from({ length: n }, (_, i) => i);

function catalog(bytes, side, expected) {
  if (bytes.length !== 143360 || sha(bytes) !== expected)
    throw new Error(`Bad Dudes: expected the 140 KB ${side} disk (SHA-256 ${expected})`);
  return Object.fromEntries(readDos33Image(bytes).files.map(f => [f.name, f.data]));
}

// Each 28 consecutive DHR dots (aux, main, aux, main) encode seven colors.
// Keep the 140 logical pixels, reducing four bits to two. For scenery choose
// the phase bit per output byte; moving objects keep one phase across a frame.
// 0 black, 1 violet, 2 green, 3 white; +4 selects cyan/orange. Dark
// lettering must differ from the sky in dots, not just in the shared phase.
const scenery = [0, 1, 2, 5, 6, 1, 2, 5, 0, 1, 2, 5, 6, 6, 6, 3];
const skyline = [0, 1, 2, 5, 0, 1, 2, 3, 0, 1, 2, 5, 6, 6, 3, 3];
const actors =  [0, 1, 2, 3, 1, 1, 2, 3, 1, 1, 3, 1, 2, 2, 3, 3];
const solid = range(16).map(c => c ? 3 : 0);
const transparent = range(16).map(c => (c & 1) | ((c >> 1) & 2));

function reduce(row, palette, darkLine = false) {
  const out = new Uint8Array(row.length / 2);
  for (let x = 0; x < row.length; x += 4) {
    let dots = 0;
    for (let k = 0; k < 4 && x + k < row.length; k++) dots |= (row[x + k] & 127) << (7 * k);
    let bits = 0, left = 0, right = 0;
    for (let i = 0; i < 7; i++, dots >>>= 4) {
      const index = dots & 15;
      const color = darkLine && index === 5 ? 0 : palette[index];
      bits |= (color & 3) << (i * 2);
      if (color === 0 || color === 3) continue;
      const vote = color & 4 ? 1 : -1;
      if (i <= 3) left += vote;
      if (i >= 3) right += vote;
    }
    out[x / 2] = (bits & 127) | (left > 0 ? 128 : 0);
    if (x + 2 < row.length) out[x / 2 + 1] = (bits >> 7) | (right > 0 ? 128 : 0);
  }
  return out;
}

export function titlePage(c) {
  const page = new Uint8Array(0x2000);
  for (let i = 0; i < page.length; i += 2)
    page.set(reduce([c[i], c[i + 0x2000], c[i + 1], c[i + 0x2001]], skyline, i & 0x400), i);
  return page;
}

export function makeTables(font) {
  const tables = new Uint8Array(0xe00); // bank 2, $D000-$DDFF
  for (let id = 0; id < 90; id++) {
    for (let y = 0; y < 8; y++) {
      const p = (id >> 1) * 64 + (id & 1) * 4 + y * 8;
      tables.set(reduce(font.subarray(p, p + 4), solid), 16 * id + 2 * y);
    }
  }
  for (let y = 0; y < 192; y++) {
    const offset = (y & 7) * 1024 + ((y >> 3) & 7) * 128 + (y >> 6) * 40 - 8;
    tables[0x600 + y] = offset;
    tables[0x700 + y] = offset >> 8;
    if (y < 128) {
      const bg = 0x400 + 40 * y - 8;
      tables[0x800 + y] = bg;
      tables[0x880 + y] = bg >> 8;
    }
  }
  return tables;
}

// A sprite file has four bytes per frame (height, DHR columns, offset)
// and two column-major planes starting at +$200. Keep G's frame IDs, sizes
// and mask offsets. Pack both planes row-major for the new blitter.
export function spriteBank(sets, tables) {
  const common = !!tables;
  const base = common ? 0x6000 : 0x8a00;
  const size = common ? 0x2a00 : 0x1300;
  const bytes = new Uint8Array(size + (common ? 0 : 256));
  const metadata = common ? tables.subarray(0x900) : bytes.subarray(size);
  const pitch = common ? 256 : 32;
  let id = 0, pos = 0;
  for (const data of sets) {
    for (let i = 0; i < data[0]; i++, id++) {
      const p = 2 + 4 * i, h = data[p], w = data[p + 1];
      const start = 512 + data[p + 2] + data[p + 3] * 256;
      const area = w * h;
      if (!w || !h || (w & 1) || area / 2 > 127 || start + 2 * area > data.length ||
          pos + area > size || id >= (common ? 90 : 32))
        throw new Error(`sprite ${id} does not fit its bank`);
      const ink = common && id < 52 ? 0x80 : 0;
      const fields = [h, w, base + pos, (base + pos) >> 8, (area >> 1) | ink];
      fields.forEach((v, j) => { metadata[id + pitch * j] = v; });
      for (let plane = 0; plane < 2; plane++) {
        for (let y = 0; y < h; y++) {
          const row = range(w).map(x => data[start + plane * area + x * h + y]);
          let carry = plane << 7; // outside the image: transparent mask, zero dots
          for (const b of reduce(row, plane ? transparent : actors)) {
            bytes[pos++] = (b & 127) | carry;
            carry = (b & 64) << 1;
          }
        }
      }
    }
  }
  if (common && id !== 90) throw new Error("expected 90 shared actor frames");
  return bytes;
}

function level(tiles, spawns, rooms) {
  const bytes = new Uint8Array(0x1300);
  bytes.set(spawns);
  const maps = tiles.subarray(4096, 4096 + rooms * 320);
  if (maps.length !== rooms * 320 || maps.some(id => id >= 128))
    throw new Error("invalid Bad Dudes room map");
  bytes.set(maps, 256);
  for (let i = 0; i < 4096; i += 4)
    bytes.set(reduce(tiles.subarray(i, i + 4), scenery, i & 4), 0xb00 + i / 2);
  return bytes;
}

const hook = (at, before, target, why) => ({ at, before, after: [0x4c, target & 255, target >> 8], why });
const skip = (at, opcode, why) => ({ at, before: [opcode], after: [0x60], why });

function title(front) {
  const bytes = new Uint8Array(0x2900);
  bytes.set(titlePage(front.C));
  bytes.set(applyPatches(front.L.subarray(0, 0x900), 0xde00, [
    skip(0xe4cf, 0xa9, "the converter packed the actor sets"),
    skip(0xe67c, 0x38, "no AUXMOVE after a page clear"),
    hook(0xe694, [0x8d, 0x83, 0xc0], 0xe6bd, "the title is still at $6000"),
    skip(0xe6ca, 0xa9, "no AUXMOVE after copying the title"),
  ]), 0x2000);
  return bytes;
}

function game(g) {
  // The floppy loader drops the last sector. $FF00 is live state, not code.
  return applyPatches(g.subarray(0, 0x2100), 0xde00, [
    hook(0xe305, [0xa9, 0, 0x8d], 0xe31d, "the input poll already set jump and attack"),
    hook(0xf8f1, [0x8d, 0x2e, 0xff], 0xb000, "use F's native actor entry instead of the IIe shifter"),
  ]);
}

function engine(front, { input, io, video }) {
  const bytes = new Uint8Array(0x1800);
  bytes.set(applyPatches(front.E.subarray(0, 0x800), 0xa800, [
    hook(0xa809, [0x4c, 0x46, 0xac], input.org, "native controls"),
    skip(0xa821, 0x4c, "no insert-side-A prompt"),
    hook(0xa82a, [0x4c, 0x38, 0xae], io.symbols.BOSS, "load boss"),
    hook(0xa861, [0xad, 0x14, 0xff], io.symbols.DISPATCH, "load title or stage"),
    skip(0xabd1, 0x20, "no AUXMOVE after a page clear"),
  ]));
  const v = video.symbols;
  bytes.set(applyPatches(front.F, 0xb000, [
    hook(0xb003, [0x4c, 0x20, 0xb5], v.ROOM, "compose room"),
    hook(0xb00c, [0x4c, 0xcc, 0xb4], v.TILE_AT, "tile collision"),
    hook(0xb00f, [0x4c, 0x45, 0xb8], v.ERASE, "restore hidden page"),
    hook(0xb012, [0x4c, 0x19, 0xb3], v.RESET_DIRTY, "reset dirty lists"),
    hook(0xb739, [0xa6, 0x24, 0xe0], v.GLYPH, "draw decoded character"),
  ]), 0x800);
  return bytes;
}

// Both ROM checks and card checks are made by the guest, before executing
// an overlay. Each card file is a whole number of 256-byte pages.
export const layout = [
  ["TITLE", 0x60, 0x29], ["GAME", 0xde, 0x21], ["ACTORS", 0x60, 0x2a], ["ENEMIES", 0x8a, 0x14],
  ...range(7).map(i => [`LEVEL${i + 1}`, 0x0d, 0x13]),
  ...range(7).map(i => [`BOSS${i + 1}`, 0x8a, 0x14]),
];

function fileTable(files) {
  const checks = layout.map(([key, , pages]) => {
    const data = files[key + ".BIN"];
    if (data.length !== pages * 256) throw new Error(`wrong length for ${key}`);
    let a = 0, b = 0;
    for (const byte of data) { a = (a + byte) & 255; b = (b + a) & 255; }
    return [a, b];
  });
  return `
names:   .byte "${layout.map(([name]) => name.padEnd(8) + "BIN").join("")}"
name_at: .byte ${layout.map((_, i) => i * 11)}
starts:  .byte ${layout.map(v => v[1])}
pages:   .byte ${layout.map(v => v[2])}
sums:    .byte ${checks.map(v => v[0])}
sums2:   .byte ${checks.map(v => v[1])}
`;
}

function part(file, org, limit, constants = {}, extra = "") {
  const defines = Object.entries(constants).map(([name, n]) => `${name} = ${n}\n`).join("");
  const source = fs.readFileSync(path.join(patches, file), "utf8");
  const asm = assemble(checkSymbols(defines + source + "\n" + extra));
  if (asm.org !== org || org + asm.bytes.length > limit)
    throw new Error(`${file} exceeds $${org.toString(16)}-$${(limit - 1).toString(16)}`);
  return asm;
}

export function buildGlue(files) {
  const rom = fs.readFileSync(new URL("../../emulator/Data/badger6502.bin", import.meta.url));
  if (sha(rom) !== ROM) throw new Error("Bad Dudes: unsupported 3RIC DOS ROM");
  const signatures = [["open_cd", 0xecea], ["find_entry", 0xe9a0], ["open_entry", 0xe7b4],
    ["read_part", 0xeb69], ["proxy", 0xf1bb, 11]];
  const resident = part("sevencities/resident.s", 0xcf00, 0xd000);
  const input = part("baddudes/input.s", 0xae00, 0xb000);
  const columns = range(168).map(x => 2 * Math.floor(x / 7) + (x % 7 >= 4 ? 1 : 0));
  const video = part("baddudes/video.s", 0xb02a, 0xb6ab, {}, `.byte ${columns}`);
  const io = part("baddudes/io.s", 0xbb00, 0xc000, {
    ...Object.fromEntries(layout.map(([key], i) => [key, i])), KEY_TICKS: input.symbols.KEY_TICKS,
  }, fileTable(files));
  const loader = part("baddudes/loader.s", 0x0800, 0x0a00, {
    NMI_ENTRY: resident.symbols.NMI_ENTRY, IRQ_ENTRY: resident.symbols.IRQ_ENTRY, COPY_PAGES: io.symbols.COPY_PAGES,
  }, signatures.map(([key, at, n = 8]) => `${key}: .byte ${[...rom.subarray(at, at + n)]}`).join("\n"));
  return { loader, resident, input, video, io };
}

export function packProgram(glue, core, tables, scores) {
  const prg = new Uint8Array(0x3200 - 0x0800);
  prg.set(glue.loader.bytes);
  prg[0x200] = 0xa0; // B's cold-start marker, then its ten score entries
  prg.set(scores, 0x210);
  prg.set(glue.resident.bytes, 0x300);
  prg.set(core, 0x400);
  for (const part of [glue.input, glue.io, glue.video])
    prg.set(part.bytes, 0x400 + part.org - 0xa800);
  prg.set(tables, 0x1c00);
  return prg;
}

export function buildFolder(frontDisk, backDisk) {
  const front = catalog(frontDisk, "Front", FRONT);
  const back = catalog(backDisk, "Back", BACK);
  const tables = makeTables(front.J);
  const files = {
    "TITLE.BIN": title(front),
    "GAME.BIN": game(front.G),
    "ACTORS.BIN": spriteBank([front.H, front.Y, front.V, front.W, front.U], tables),
    "ENEMIES.BIN": spriteBank([front.T, front.S]),
  };
  // Both sides have a Q file and reuse letters for different art.
  for (const i of range(7)) {
    const side = i === 0 ? front : back;
    files[`LEVEL${i + 1}.BIN`] = level(side["RDFHJLN"[i]],
      side.Q.subarray(i * 256, (i + 1) * 256), front.G[0xe652 - 0xde00 + i]);
    files[`BOSS${i + 1}.BIN`] = spriteBank([side["XRSTUVW"[i]]]);
  }
  const glue = buildGlue(files);
  const prg = packProgram(glue, engine(front, glue), tables, front.B.subarray(0x14e, 0x1ee));
  return { [PRG]: prg, ...files };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [front, back, out] = process.argv.slice(2);
  if (!front || !back || !out || process.argv.length !== 5) {
    console.error("usage: node codegen/tools/port-baddudes.mjs <Front.DSK> <Back.DSK> <output-dir>");
    process.exit(2);
  }
  const files = buildFolder(fs.readFileSync(front), fs.readFileSync(back));
  const dir = path.join(out, FOLDER);
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(dir); // never overwrite an existing card folder
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), data, { flag: "wx" });
  console.log(`Wrote ${dir}. Copy the whole folder to the SD card, then CD ${FOLDER} and BRUN ${PRG} 0800.`);
}
