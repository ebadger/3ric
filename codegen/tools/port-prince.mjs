// Local conversion only. Neither the owner's disk nor PRINCE/ is redistributable.
// node codegen\tools\port-prince.mjs <IIc+ image> <output directory>
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

export const FOLDER = "PRINCE";
export const PRG = "POP0800.PRG";
const DISK_SHA256 = "88495ac330a8332ea013b8856de698d6020c55e3510f0168233fa86046d328d6";
const ROM_SHA256 = "fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435";
const hash = b => createHash("sha256").update(b).digest("hex");
const source = name => fs.readFileSync(new URL(`../patches/${name}`, import.meta.url), "utf8");
const word = (b, i) => b[i] | (b[i + 1] << 8);
const SECTOR = 512;
const LEVEL = 103;                    // header, title, 24 + 24 + 8 + 30 program sectors
const SCENE = LEVEL + 14 * 7;         // 2 index + 5 level sectors per stage
const CHAMBER = SCENE + 4;            // two more two-sector indexes
const ENDING = CHAMBER + 16;
const SCORE = ENDING + 16;
const THEME = SCORE + 8;
const FINALE = THEME + 2;
const ART = FINALE + 2;
const MOVE = 0x2600;                  // auxiliary $3A00-$5FFF -> $6000-$85FF
const DRAW = 0x1800;                  // main $EEAA-$F7E3 -> bank 1 $D6AA-$DFE3
const TABLES = 0x8600;

// The file called PRODOS is a bootstrap, not a file system containing the
// levels. Its $D000 driver reads nine consecutive 512-byte blocks per track.
function track(side, number, page = 0) {
  return (side ? 0x29800 : 0x2000) + number * 0x1200 + page * 256;
}

function unpack(image) {
  const game = Buffer.alloc(65536), main = Buffer.alloc(65536);
  function load(mem, addr, t, pages = 18, skip = 0) {
    const start = track(0, t, skip);
    mem.set(image.subarray(start, start + pages * 256), addr);
  }
  load(game, 0x0400, 4, 10);
  load(game, 0x0e00, 3);
  load(game, 0x2000, 4, 8, 10);
  load(game, 0x2800, 15, 54);
  // The game's $4906 would copy these pages from main into auxiliary LC RAM.
  load(game, 0xd000, 19, 16, 2);
  load(game, 0xe000, 20, 14, 4);
  load(game, 0xee00, 21);
  load(main, 0xe000, 2, 10);
  load(main, 0xee00, 1);
  return { game, main };
}

// Original (NMOS) instruction streams only. In these spans JSR, columns
// C-E, and the $x9 absolute,Y opcodes are three bytes. Implied/accumulator
// opcodes occupy columns 8/A plus BRK, RTI and RTS. Don't scan bytecode or
// data: a byte that happens to look like a JSR is not a relocation.
function operands(mem, spans, visit) {
  for (const [start, end] of spans) {
    let pc = start;
    while (pc < end) {
      const op = mem[pc];
      if (op === 0x20 || (op & 0x0f) >= 0x0c || (op & 0x1f) === 0x19) {
        visit(pc, word(mem, pc + 1));
        pc += 3;
      } else if (op === 0 || op === 0x40 || op === 0x60 || (op & 0x0d) === 8) pc++;
      else pc += 2;
    }
    if (pc !== end) throw new Error(`instruction straddles $${end.toString(16)}`);
  }
}

function relocate(game) {
  const code = [
    [0x0c6e, 0x0c8b], [0x1486, 0x1fa9], [0x2000, 0x27fb],
    [0x3a00, 0x3a18], [0x3a1c, 0x44fe], [0x4500, 0x4521], [0x452b, 0x4bf1],
    [0x4c00, 0x4c51], [0x4d23, 0x5215], [0x5218, 0x53d7],
    [0x5400, 0x5418], [0x5498, 0x594c], [0x5974, 0x5dc0],
    [0xd6c5, 0xd7ba], [0xdc12, 0xdd16], [0xe14f, 0xe1f2], [0xe204, 0xe677],
    [0xe6a9, 0xe965], [0xf49a, 0xf863], [0xf9b5, 0xfcb7],
  ];
  operands(game, code, (pc, addr) => {
    if (addr >= 0x3a00 && addr < 0x6000) game.writeUInt16LE(addr + MOVE, pc + 1);
  });
  // Split A/X pointers into the HUD and scripted character tables.
  for (const pc of [0x4d26, 0x4d9d, 0x4daf, 0x4db6, 0x4e07, 0x4e1b,
    0x5554, 0x558f, 0x5cb1, 0x5cd8, 0x5cf9]) {
    if (game[pc] !== 0xa2) throw new Error(`expected LDX at $${pc.toString(16)}`);
    game[pc + 1] += MOVE >> 8;
  }
  game.copy(game, 0x6000, 0x3a00, 0x6000);
  game.fill(0, 0x3a00, 0x6000);
}

function renderer(main, game, bank, lookup) {
  const start = 0xeeaa, end = 0xf7e4;
  operands(main, [[start, end]], (pc, addr) => {
    if (addr >= start && addr < end) main.writeUInt16LE(addr - DRAW, pc + 1);
    if (addr >= 0xe000 && addr < 0xea00) main.writeUInt16LE(TABLES + addr - 0xe000, pc + 1);
    // It rewrites the low byte at run time. Keep $02-$04 but redirect
    // the whole page away from I/O to private scratch in RAM2.
    if (addr >= 0xc002 && addr <= 0xc004) main[pc + 2] = 0xca;
  });
  for (const a of [0xe987, 0xe995]) {
    for (let i = 0; i < 7; i++) main[a + i] += (TABLES - 0xe000) >> 8;
  }
  main.set([0x4c, lookup & 255, lookup >> 8], 0xeeea);
  game.set(main.subarray(0xe000, 0xea00), TABLES);
  bank.set(main.subarray(start, end), start - DRAW - 0xd000);
  bank[0xfff] = 0xa5;                // Seven Cities resident's bank signature
}

function hgr(y) {
  return (y & 7) * 1024 + ((y >> 3) & 7) * 128 + (y >> 6) * 40;
}

// Both sides use the same chamber. This stream runs bottom-to-top from
// the right edge, with $FE count value for repeats.
function chamber(image) {
  const result = Buffer.alloc(8192);
  let pos = track(0, 31), left = 0, value;
  for (let x = 39; x >= 0; x--) {
    for (let y = 191; y >= 0; y--) {
      if (!left) {
        value = image[pos++];
        left = 1;
        if (value === 0xfe) {
          left = image[pos++] || 256;
          value = image[pos++];
        }
      }
      result[hgr(y) + x] = value | 128;
      left--;
    }
  }
  return result;
}

// Double-hi-res: even rows then odd rows, column by column. Collapse each
// four-bit color to a two-bit pair in 3RIC's orange/blue hi-res palette.
function picture(image, src, logo = false) {
  const pixels = Buffer.alloc(80 * 192);
  let at = src + 1;
  for (let x = 0; x < 80; x++) {
    for (let parity = 0; parity < 2; parity++) {
      for (let y = parity; y < 192;) {
        const v = image[at++], n = v & 128 ? image[at++] : 1;
        if (!n || y + 2 * (n - 1) >= 192) throw new Error("invalid title column");
        for (let j = 0; j < n; j++, y += 2) pixels[y * 80 + x] = v & 127;
      }
    }
  }
  // The logo is a second stream with positioned runs and transparent skips.
  at = src + 0x3400;
  let col = 0, row = 0;
  while (logo && at < image.length && image[at] !== 255) {
    const run = image[at++];
    if (run === 128) { col = image[at++]; row = image[at++]; continue; }
    const v = run & 128 ? image[at++] : run;
    for (let i = 0; i < (run & 128 ? run & 127 : 1); i++) {
      if (v < 128) pixels[row * 80 + col] = v;
      if (++row === 192) { row = 0; col++; }
    }
  }
  const out = Buffer.alloc(8192);
  const colors = logo ? [0, 1, 0, 1, 0, 1, 2, 2, 0, 1, 2, 3, 1, 3, 2, 3]
    : [0, 0, 0, 1, 1, 2, 2, 3, 0, 1, 1, 3, 2, 3, 3, 3];
  for (let y = 0; y < 192; y++) {
    const line = hgr(y);
    for (let x = 0; x < 280; x += 2) {
      const j = y * 80 + Math.floor(x * 2 / 7);
      const shift = x * 2 % 7;
      const pair = shift > 3 ? pixels[j] | (pixels[j + 1] << 7) : pixels[j];
      const c = (pair >> shift) & 15;
      for (let b = 0; b < 2; b++) {
        const bit = x + b;
        out[line + Math.floor(bit / 7)] |= 128 | (((colors[c] >> b) & 1) << (bit % 7));
      }
    }
  }
  return out;
}

// The player stays the same across disk changes. Its first four pages
// select the score. Relocate its instructions AND the split address tables.
function music(image) {
  const audio = Buffer.alloc(65536);
  const intro = track(0, 34, 2);
  audio.set(image.subarray(intro, intro + 0x1000), 0xd000);
  const delta = 0xd000 - 0x9c00;
  operands(audio, [[0xd400, 0xd406], [0xdbd3, 0xdff6]], (pc, addr) => {
    if (addr >= 0xd000 && addr < 0xe000) audio.writeUInt16LE(addr - delta, pc + 1);
  });
  for (const [a, n] of [[0xdb4e, 32], [0xdb7e, 16], [0xdbea, 1]]) {
    for (let i = 0; i < n; i++) audio[a + i] -= delta >> 8;
  }
  function score(at, count) {
    const part = Buffer.from(image.subarray(at, at + 1024));
    for (let i = 0; i < count; i++) part[0x68 + i] -= delta >> 8;
    return part;
  }
  return [score(track(0, 20), 17), audio.subarray(0xd400, 0xe000),
    score(intro, 13), score(track(1, 34, 2), 3)];
}

// Each sprite stays whole within one SD sector. Two index bytes select
// the sector and an even byte offset. Keep adjacent animation frames close.
function resources(image, game) {
  const sectors = [], sheets = new Map(), sprites = new Map();
  function sheet(side, t, skip, base, count) {
    const start = track(side, t, skip);
    if (sheets.has(start)) return sheets.get(start);
    const index = Buffer.alloc(count * 2);
    // Cluster the two torch animations with the timer digits, then
    // pieces of floor and gate drawn together. Keep the original IDs.
    const together = count === 127 ? [
      81, 82, 83, 84, 85, 86, 97, 98, 99, 100, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122,
      1, 2, 3, 4, 19, 21, 27, 31, 32, 33, 45, 46, 69, 55, 67, 68, 70, 54, 13, 30, 23, 12,
    ] : [];
    const order = new Set(together);
    for (let id = 1; id <= count; id++) order.add(id);
    let used = SECTOR;
    for (const id of order) {
      const pos = start + word(image, start - 1 + 2 * id) - base;
      const size = 2 + image[pos] * image[pos + 1];
      if (pos < start || pos + size > start + 0x2400 || size <= 2 || size > SECTOR)
        throw new Error(`bad sprite ${id} at $${pos.toString(16)}`);
      const sprite = image.subarray(pos, pos + size);
      const key = hash(sprite);
      if (!sprites.has(key)) {
        if (used + size > SECTOR) {
          sectors.push(Buffer.alloc(SECTOR));
          used = 0;
        }
        sprites.set(key, [sectors.length - 1, used >> 1]);
        sectors.at(-1).set(sprite, used);
        used += size + (size & 1);
      }
      index.set(sprites.get(key), (id - 1) * 2);
    }
    sheets.set(start, index);
    return index;
  }
  const kid = [
    sheet(0, 7, 0, 0x6000, 65), sheet(0, 9, 0, 0x8400, 70),
    sheet(0, 11, 0, 0x0800, 78), sheet(0, 12, 6, 0xa800, 45),
  ];
  function directory(size) {
    const data = Buffer.alloc(size * SECTOR, 0xff);
    kid.forEach((index, i) => data.set(index, 2 * SHEETS[i]));
    return data;
  }
  const levels = [];
  for (let n = 1; n <= 14; n++) {
    const side = n >= 3 ? 1 : 0;
    const pos = track(side, game[0xfce4 + n], game[0xfcf3 + n] * 9);
    const stage = directory(7);
    stage.set(image.subarray(pos, pos + 0x900), 0x400);
    const palace = game[0xfcb7 + n] === 1;
    const guard = game[0xfcd5 + n];
    const groups = [
      sheet(palace ? 1 : 0, palace ? 0 : 5, 0, 0x6000, 127),
      sheet(palace ? 1 : 0, palace ? 2 : 18, 0, 0x8400, palace ? 50 : 51),
      sheet(side, [13, 3, 4, 5, 10, 11][guard], [12, 0, 6, 12, 0, 6][guard], 0x9600, 32),
    ];
    groups.forEach((data, i) => stage.set(data, 2 * SHEETS[4 + i]));
    levels.push(stage);
  }
  for (const side of [0, 1]) {
    const scene = directory(2);
    scene.set(sheet(side, side ? 24 : 29, 0, 0x6000, side ? 73 : 103), 2 * SHEETS[4]);
    scene.set(sheet(0, 28, 13, 0x9f00, 8), 2 * SHEETS[7]);
    levels.push(scene);
  }
  if (sectors.length >= 255) throw new Error("sprite store exceeds one-byte sector index");
  return { levels, sectors };
}

// First entry for each sheet. Frame numbers on disk and in the game start at 1.
const SHEETS = [0, 65, 135, 213, 258, 385, 436, 468];
const defs = values => Object.entries(values).map(([name, n]) => `${name} = ${n}\n`).join("");

export function buildGlue(sectors) {
  const rom = fs.readFileSync(new URL("../../emulator/Data/badger6502.bin", import.meta.url));
  if (hash(rom) !== ROM_SHA256) throw new Error("unsupported 3RIC ROM revision");
  const resident = assemble(source("sevencities/resident.s"));
  const sheets = Object.fromEntries(SHEETS.map((i, n) => [`SHEET${n}`, 0xd000 + 2 * i - 2]));
  const runtime = assemble(defs({
    LEVEL, SCENE, CHAMBER, ENDING, SCORE, THEME, FINALE, ART, IMAGES: sectors - ART, ...sheets,
  }) + source("prince/runtime.s"));
  const r = runtime.symbols;
  const sum = rom.subarray(0xe100, 0x10000).reduce((s, b) => (s + b) & 0xffff, 0);
  const loader = assemble(defs({ ROMSUM: sum, SECTORS: sectors, ENTER: r.ENTER }) + source("prince/loader.s"));
  if (loader.symbols.RES_IMAGE !== loader.org + loader.bytes.length ||
      resident.org !== 0xcf00 || resident.symbols.RESIDENT_END > 0xcff0 || resident.bytes.length > 256)
    throw new Error("resident layout mismatch");
  const prg = Buffer.concat([loader.bytes, resident.bytes], loader.bytes.length + 256);
  return { runtime, resident, loader, prg };
}

// In the order consumed by the loader, with the self-overwriting run last.
export function packProgram(game, bank, { runtime, resident }) {
  const r = runtime.symbols;
  for (const { pc, bytes } of runtime.listing) {
    const end = pc + bytes.length;
    if (pc >= 0xd400 && end <= 0xd6aa) bank.set(bytes, pc - 0xd000);
    else if ([[0x091e, 0x09eb], [0x0a5f, 0x0c33], [0x0d15, 0x0e00],
      [0xeb30, 0xec00], [0xfe30, 0xfffa]].some(([lo, hi]) => pc >= lo && end <= hi)) game.set(bytes, pc);
    else throw new Error(`runtime overflow at $${pc.toString(16)}`);
  }
  const jump = (pc, addr) => game.set([0x4c, addr & 255, addr >> 8], pc);
  for (const [pc, addr] of [
    [0x0406, r.CONTROLS], [0x041b, r.RETURN], [0x0439, r.CLEAR], [0x043c, r.SPRITE],
    [0x043f, r.TILE], [0x0442, r.SAVE_BG], [0x0445, r.TEXT], [0x0448, r.MASK],
    [0x044b, r.FILL], [0x044e, r.RESTORE], [0x0451, r.DIMENSIONS], [0x0454, r.RETURN],
    [0x0460, r.STAGE], [0x0463, r.TITLE], [0x046c, r.STORY],
    [0x04ab, r.SAVE], [0x04ae, r.RESUME], [0x04b7, r.CUE], [0x04ba, r.TICK],
    [0x04c3, r.RETURN], [0x04c6, r.RETURN], [0x04d8, r.RETURN],
    [0x04de, r.TITLE], [0x04e1, r.VICTORY], [0x04ed, r.RETURN],
    [0x08cc, r.RESET_BG], [0xf933, r.RETURN],
  ]) jump(pc, addr);
  // One undo list regardless of the logical page. Never show page 1 (code)
  // or clear the text page (the game's entry table lives there now).
  game.set([0xa9, 0], 0x062a);
  game.set([0xa2, 0], 0x0725);
  for (const pc of [0x2015, 0x201e, 0x2029, 0x2042, 0x20e2, 0x20f3, 0x20f6,
    0x2466, 0x2469, 0x275c, 0x275f]) game.fill(0xea, pc, pc + 3);
  game[0xe1d3] = 0x55;
  game[0xe0d8] = 0x55;
  game[0x503b + MOVE] = 0x4c;        // XOR the glint once, not once per logical page
  game.writeUInt16LE(r.FRAME, 0x2190);
  for (const [pc, addr] of [[0xd946, r.PAUSED], [0xd962, r.READ_KEY]]) {
    game[pc] = 0x20;
    game.writeUInt16LE(addr, pc + 1);
  }
  game[0xd96b] = 0x9c;                // $C010 does not report key-up on 3RIC
  game.writeUInt16LE(0xa000, 0x0ca6); // the player's start and tick entries
  game.writeUInt16LE(0xa003, 0x0cb7);
  game.writeUInt16LE(resident.symbols.NMI_ENTRY, 0xfffa);
  game.writeUInt16LE(resident.symbols.IRQ_ENTRY, 0xfffe);
  return Buffer.concat([game.subarray(0x6000, 0x9000), game.subarray(0xd000), bank, game.subarray(0x0400, 0x4000)]);
}

export function buildFolder(image) {
  if (image.length !== 819200 || hash(image) !== DISK_SHA256)
    throw new Error("expected the original 819200-byte Prince of Persia IIc+ disk (raw blocks, no 2IMG header)");
  const { game, main } = unpack(image);
  const { levels, sectors } = resources(image, game);
  const glue = buildGlue(ART + sectors.length);
  const bank = Buffer.alloc(4096);
  relocate(game);
  renderer(main, game, bank, glue.runtime.symbols.LOOKUP);
  const program = packProgram(game, bank, glue);
  const header = Buffer.alloc(SECTOR), save = Buffer.alloc(SECTOR);
  header.write("3RICPOP1");
  save.write("POPSAVE1");
  save[16] = 0xff;
  const data = Buffer.concat([
    header, picture(image, track(0, 22), true), program, ...levels, chamber(image),
    picture(image, track(1, 21)), ...music(image), ...sectors,
  ]);
  if (data.length !== glue.loader.symbols.SECTORS * SECTOR) throw new Error("card layout mismatch");
  return { [PRG]: glue.prg, "PRINCE.DAT": data, "PRINCE.SAV": save };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [disk, out] = process.argv.slice(2);
  if (!disk || !out) throw new Error("usage: node codegen\\tools\\port-prince.mjs <disk.2MG> <output-dir>");
  const files = buildFolder(fs.readFileSync(disk));
  const dir = path.join(out, FOLDER);
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(dir);
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx" });
  console.log(`Wrote ${dir}. Copy the whole folder to FAT32, then CD PRINCE and BRUN ${PRG} 0800.`);
}
