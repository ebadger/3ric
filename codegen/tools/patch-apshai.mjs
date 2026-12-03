// Temple of Apshai (Automated Simulations, 1979/80, Applesoft DOS 3.3) on 3ric.
//
//   node codegen/tools/patch-apshai.mjs <APSHAI.DSK> <output.woz>
//
// The disk is the 143,360-byte DOS-order image whose catalog boots TEMPLE,
// then RUN INN and RUN DM. DOS 3.3 and the program stay in main RAM; 3ric's
// MSBASIC is relocated into language-card RAM the way the Adventure port does,
// and the dungeon view calls the ROM hi-res routines. The game disk and the
// patched WOZ stay local. This file is the patcher only.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assemble } from "./asm6502.mjs";
import { buildWozFromDsk } from "./wozgen.mjs";
import { patchWozSectors, readWozSectors, sha256 } from "./wozedit.mjs";
import { APPLESOFT_TOKEN_MAP, ROM_SHA256, buildPayload } from "./patch-adventure.mjs";

export const INPUT_DSK_SHA256 = "4788b0888262002aebb1a3277024eebec2648260ef522101ab46ff13a3088cc7";
export { ROM_SHA256 };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const physicalSector = logical => logical === 15 ? 15 : (logical * 13) % 15;

// Adventure's map, with the slots this game actually needs put back, and the
// hi-res statements parked on statement tokens Apshai never uses.
const TOKEN_MAP = new Map(APPLESOFT_TOKEN_MAP);
TOKEN_MAP.set(0x96, 0x9b); // HTAB -> NEW
TOKEN_MAP.set(0xac, 0x89); // RUN
TOKEN_MAP.set(0xb3, 0x8f); // STOP
TOKEN_MAP.set(0x91, 0x92); // HGR -> LOAD
TOKEN_MAP.set(0x92, 0x93); // HCOLOR= -> SAVE
TOKEN_MAP.set(0x93, 0x94); // HPLOT -> DEF
TOKEN_MAP.set(0x94, 0x97); // DRAW -> CONT
TOKEN_MAP.set(0x98, 0x98); // ROT= -> LIST
TOKEN_MAP.set(0x99, 0x99); // SCALE= -> CLEAR
TOKEN_MAP.set(0xc5, 0xc5); // AT

export function retokenizeApplesoft(prog) {
  const out = Buffer.from(prog);
  let pos = 0;
  while (pos + 4 <= out.length) {
    const nextPtr = out.readUInt16LE(pos);
    if (nextPtr === 0) break;
    let p = pos + 4;
    let inQuotes = false, inRem = false, inData = false;
    while (p < out.length && out[p] !== 0) {
      const b = out[p];
      if (b === 0x22 && !inRem) inQuotes = !inQuotes;
      else if (!inQuotes && !inRem && b === 0x3a) inData = false;
      else if (!inQuotes && !inRem && !inData && b >= 0x80) {
        // END ($80) is unused by this disk. READ scans for DATA ($83), so a
        // remark cannot share that token or the inn parses the copyright line.
        if (b === 0xb2) { inRem = true; out[p] = 0x80; }
        else if (b === 0x83) inData = true;
        else {
          const mapped = TOKEN_MAP.get(b);
          if (mapped === undefined) throw new Error(`Unmapped Applesoft token 0x${b.toString(16)}`);
          out[p] = mapped;
        }
      }
      p++;
    }
    pos = p + 1;
  }
  return out;
}

function assembleHires() {
  const src = fs.readFileSync(path.join(root, "codegen", "patches", "apshai", "hires.s"), "utf8");
  const prog = assemble(src);
  if (prog.org !== 0xf200 || prog.bytes.length > 0xf3d8 - 0xf200)
    throw new Error(`hi-res glue is ${prog.bytes.length} bytes; it must stay below the ROM HGR entry at $F3D8`);
  const image = Buffer.alloc(prog.bytes.length);
  image.set(prog.bytes);
  return { image, symbols: prog.symbols };
}

function assembleLoader(tail) {
  const copy = tail === 0 ? "rts" : `
        lda #34
        sta $B7EC
        lda #3
        sta $B7ED
        lda #$0A
        sta $B7F1
        lda #1
        sta $B7E1
        jsr $B793
        ldy #0
copy_tail:
        lda $0A00,y
        sta $F300,y
        iny
        cpy #${tail}
        bne copy_tail
        rts`;
  return assemble(`
        .org $0900
        stz $B7F0
        stz $B7EB
        lda #30
        sta $B7EC
        lda #15
        sta $B7ED
        lda #$F0
        sta $B7F1
        lda #16
        sta $B7E1
        jsr $B793
        lda #32
        sta $B7EC
        lda #15
        sta $B7ED
        lda #$E0
        sta $B7F1
        lda #16
        sta $B7E1
        jsr $B793
        lda #31
        sta $B7EC
        stz $B7ED
        lda #$D0
        sta $B7F1
        lda #1
        sta $B7E1
        jsr $B793
        lda #34
        sta $B7EC
        stz $B7ED
        lda #$F2
        sta $B7F1
        lda #1
        sta $B7E1
        jsr $B793
        ${copy}
`);
}

function assembleStage1() {
  return assemble(`
        .org $BFC8
        lda #34
        sta $B7EC
        lda #2
        sta $B7ED
        sta $B7E1
        lda #$09
        sta $B7F1
        bra $BFA8
`);
}

function setToken(lc, tok, target) {
  const w = (target - 1) & 0xffff;
  lc[0x1fbb + (tok - 0x80) * 2] = w & 255;
  lc[0x1fbc + (tok - 0x80) * 2] = w >> 8;
}

export function patchApshai(input, rom, dbgText) {
  if (input.length !== 143360 || sha256(input) !== INPUT_DSK_SHA256)
    throw new Error(`Unsupported Temple of Apshai image; expected DSK SHA-256 ${INPUT_DSK_SHA256}. No output written.`);
  const payload = buildPayload(rom, dbgText);
  const hires = assembleHires();
  const tail = Math.max(0, hires.image.length - 256);
  const loader = assembleLoader(tail);
  const stage1 = assembleStage1();
  if (stage1.bytes.length > 20) throw new Error("stage1 exceeds $BFC8..$BFDB");
  if (loader.bytes.length > 256) throw new Error("sector loader exceeds 256 bytes");

  const lc = Buffer.from(payload.lc);
  const s = hires.symbols;
  // Adventure parked HTAB on RUN and POP on STOP. This game uses both.
  setToken(lc, 0x80, s.STMT_REM);      // END slot, used as REM
  setToken(lc, 0x89, 0xd51f);          // RUN
  setToken(lc, 0x8f, 0xd494);          // STOP
  setToken(lc, 0x9b, payload.symbols.STMT_HTAB);
  setToken(lc, 0x92, s.STMT_HGR);
  setToken(lc, 0x93, s.STMT_HCOLOR);
  setToken(lc, 0x94, s.STMT_HPLOT);
  setToken(lc, 0x97, s.STMT_DRAW_AT);
  setToken(lc, 0x98, s.STMT_ROT);
  setToken(lc, 0x99, s.STMT_SCALE);
  // Adventure already planted JSR/JMP to its hooks. Retarget them.
  lc[0xe363 - 0xd000] = s.PEEK_HOOK & 255;
  lc[0xe364 - 0xd000] = s.PEEK_HOOK >> 8;
  lc[0xe36e - 0xd000] = s.POKE_HOOK & 255;
  lc[0xe36f - 0xd000] = s.POKE_HOOK >> 8;

  const stage2 = Buffer.alloc(256);
  stage2.set(payload.stage2.bytes);
  const loadAt = stage2.indexOf(Buffer.from([0xa9, 0x05, 0x8d, 0xec, 0xb7, 0x9c, 0xed, 0xb7, 0x9c, 0xeb, 0xb7, 0xa9, 0xf0, 0x8d, 0xf1, 0xb7, 0xa9, 0x21, 0x8d, 0xe1, 0xb7, 0x20, 0x93, 0xb7]));
  if (loadAt < 0) throw new Error("stage2 BASIC load sequence not found");
  stage2[loadAt] = 0x20;
  stage2[loadAt + 1] = 0x00;
  stage2[loadAt + 2] = 0x09;
  stage2.fill(0xea, loadAt + 3, loadAt + 24);

  const loaderSector = Buffer.alloc(256);
  loaderSector.set(loader.bytes);

  const baseWoz = Buffer.from(buildWozFromDsk(input));
  const coordinates = Array.from({ length: 560 }, (_, i) => ({ track: i >> 4, sector: i & 15 }));
  const sectors = readWozSectors(baseWoz, coordinates);
  const data = new Map(sectors.map(item => [`${item.track}/${item.sector}`, Buffer.from(item.data)]));
  const changed = new Map();

  const editLogical = (track, logical, offset, before, after) => {
    const phys = physicalSector(logical);
    const key = `${track}/${phys}`;
    const bytes = data.get(key);
    const expected = Buffer.from(before);
    const replacement = Buffer.from(after);
    if (!bytes || expected.length !== replacement.length || offset + expected.length > 256
        || !bytes.subarray(offset, offset + expected.length).equals(expected))
      throw new Error(`Unexpected Apshai bytes at T${track}S${logical} +$${offset.toString(16)}`);
    if (!changed.has(key)) changed.set(key, Buffer.from(bytes));
    bytes.set(replacement, offset);
  };
  // This disk's DOS image sits $200 below the addresses Adventure's patcher
  // uses, so a write aimed at the running $9D00 image has to be stored $200 higher.
  const editDos = (ramAddr, after) => {
    const stored = ramAddr < 0xb600 ? ramAddr + 0x200 : ramAddr;
    const dskOff = stored >= 0xb600 ? stored - 0xb600 : stored - 0x9300;
    const pageIndex = dskOff >> 8;
    const track = Math.floor(pageIndex / 16);
    const logical = pageIndex % 16;
    const offset = dskOff & 0xff;
    const phys = physicalSector(logical);
    const cur = data.get(`${track}/${phys}`).subarray(offset, offset + after.length);
    editLogical(track, logical, offset, cur, after);
  };
  const place = (track, logical, sector) => {
    const phys = physicalSector(logical);
    const cur = data.get(`${track}/${phys}`);
    editLogical(track, logical, 0, cur, sector);
  };

  for (let sector = 0; sector < 16; sector++) place(30, sector, lc.subarray((17 + sector) * 256, (18 + sector) * 256));
  for (let sector = 0; sector < 16; sector++) place(32, sector, lc.subarray((1 + sector) * 256, (2 + sector) * 256));
  place(31, 0, lc.subarray(0, 256));
  const hiresPage = Buffer.alloc(256);
  hiresPage.set(hires.image.subarray(0, 256));
  place(34, 0, hiresPage);
  place(34, 1, stage2);
  place(34, 2, loaderSector);
  if (tail) {
    const hiresTail = Buffer.alloc(256);
    hiresTail.set(hires.image.subarray(256));
    place(34, 3, hiresTail);
  }

  // VTOC: a set bit is a free sector. Byte 0 bit (s-8) is sector 8-15; byte 1 bit s is sector 0-7.
  const alloc = (track, sectorList) => {
    const phys = physicalSector(0);
    const keyOff = 0x38 + track * 4;
    const cur = Buffer.from(data.get(`17/${phys}`).subarray(keyOff, keyOff + 2));
    const next = Buffer.from(cur);
    for (const sector of sectorList) {
      if (sector < 8) next[1] &= ~(1 << sector);
      else next[0] &= ~(1 << (sector - 8));
    }
    editLogical(17, 0, keyOff, cur, next);
  };
  alloc(30, [...Array(16).keys()]);
  alloc(32, [...Array(16).keys()]);
  alloc(31, [0]);
  alloc(34, tail ? [0, 1, 2, 3] : [0, 1, 2]);

  editDos(0xbfc8, stage1.bytes);
  editDos(0xbfa8, payload.stage1b.bytes);
  editDos(0xb78d, payload.nmiEnter.bytes);

  const dosWord = (ramAddr, value) => editDos(ramAddr, [value & 255, value >> 8]);
  dosWord(0x9d5a, 0xd0c8);
  dosWord(0x9d70, 0xd0c8);
  dosWord(0x9d5c, payload.symbols.COLD_START);
  dosWord(0x9d72, payload.symbols.COLD_START);
  dosWord(0x9d5e, 0xd0ef);
  dosWord(0x9d74, 0xd0ef);
  dosWord(0x9d60, 0xd19f);
  dosWord(0x9d76, 0xd19f);
  editDos(0x9dcc, [0xa9, 0xb0]);
  editDos(0xa4fc, [0x20, 0xd2, 0xd2]);
  editDos(0xa503, [0x4c, 0x0d, 0xd4]);
  editDos(0xa3ab, [0xe5, 0x6a]);
  editDos(0xa3b0, [0xe5, 0x6b]);
  editDos(0xa3b5, [0xa5, 0x6b]);
  editDos(0xa3b7, [0xa4, 0x6a]);
  editDos(0xa431, [0x65, 0x6a]);
  editDos(0xa435, [0x65, 0x6b]);
  editDos(0xa437, [0xc5, 0x77]);
  editDos(0xa43d, [0x85, 0x6d]);
  editDos(0xa441, [0x86, 0x6c]);
  editDos(0xa443, [0xa6, 0x6a]);
  editDos(0xa445, [0xa4, 0x6b]);
  editDos(0xa664, [0xa6, 0x79]);
  editDos(0xa83c, [0x85, 0x77]);
  editDos(0xa83e, [0x85, 0x73]);
  editDos(0xa841, [0x85, 0x76]);
  editDos(0xa843, [0x85, 0x72]);

  for (const name of ["TEMPLE", "INN", "DM"]) {
    const file = catalogFile(data, name);
    const raw = Buffer.concat(file.pairs.map(([t, s]) => data.get(`${t}/${physicalSector(s)}`)));
    const len = raw[0] | (raw[1] << 8);
    const retok = retokenizeApplesoft(raw.subarray(2, 2 + len));
    const next = Buffer.from(raw);
    retok.copy(next, 2);
    for (let i = 0; i < file.pairs.length; i++) {
      const [t, s] = file.pairs[i];
      const orig = data.get(`${t}/${physicalSector(s)}`);
      const updated = next.subarray(i * 256, (i + 1) * 256);
      if (!orig.equals(updated)) editLogical(t, s, 0, orig, updated);
    }
  }

  const patches = [...changed].map(([key, before]) => {
    const [track, sector] = key.split("/").map(Number);
    return { track, sector, offset: 0, before: before.toString("hex"), after: data.get(key).toString("hex") };
  });
  return { woz: patchWozSectors(baseWoz, patches), baseWoz, patches, hires, payload };
}

function catalogFile(data, name) {
  const vtoc = data.get(`17/${physicalSector(0)}`);
  let t = vtoc[1], s = vtoc[2];
  const seen = new Set();
  while (t !== 0) {
    if (seen.has(t * 16 + s)) throw new Error("broken catalog");
    seen.add(t * 16 + s);
    const cat = data.get(`${t}/${physicalSector(s)}`);
    for (let i = 0; i < 7; i++) {
      const e = cat.subarray(0x0b + i * 35, 0x0b + i * 35 + 35);
      if (e[0] === 0 || e[0] === 0xff) continue;
      const found = String.fromCharCode(...Array.from(e.subarray(3, 33), b => b & 0x7f)).replace(/ +$/, "");
      if (found !== name) continue;
      const list = data.get(`${e[0]}/${physicalSector(e[1])}`);
      const pairs = [];
      for (let k = 0; k < 122; k++) {
        const dt = list[0x0c + 2 * k], ds = list[0x0d + 2 * k];
        if (dt === 0) break;
        pairs.push([dt, ds]);
      }
      return { pairs };
    }
    t = cat[1];
    s = cat[2];
  }
  throw new Error(`catalog is missing ${name}`);
}

function main(args) {
  if (args.length !== 2)
    throw new Error("Usage: node codegen\\tools\\patch-apshai.mjs <APSHAI.DSK> <output.woz>");
  const [input, output] = args.map(name => path.resolve(name));
  if ((process.platform === "win32" ? input.toLowerCase() === output.toLowerCase() : input === output))
    throw new Error("Input and output must be different files");
  const rom = fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.bin"));
  const dbgText = fs.readFileSync(path.join(root, "emulator", "Data", "badger6502.dbg"), "utf8");
  const result = patchApshai(fs.readFileSync(input), rom, dbgText);
  fs.writeFileSync(output, result.woz, { flag: "wx" });
  console.log(`Created ${output}\nTemple of Apshai / 3ric adapter; hardware verification required.\nChanged sectors: ${result.patches.length}\nSHA-256: ${sha256(result.woz)}`);
}

if (typeof process !== "undefined" && process.argv[1]
    && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`patch-apshai: ${error.message}`); process.exitCode = 1; }
}
