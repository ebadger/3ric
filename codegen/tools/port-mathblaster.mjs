// node codegen/tools/port-mathblaster.mjs <MATH.BLASTER.PLUS.DSK> <output-dir>
// Keep the input and MATH0800.PRG local. The Apple IIe Forth runtime is not copied.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assemble } from "./asm6502.mjs";

export const PRG = "MATH0800.PRG";
const sha256 = "8599f0c35de1a98fab9bac4fe147a5a61b44e6243150662ab8d9653a72d83b38";
const subjects = ["ADD", "SUB", "MUL", "DIV", "FRA", "REV"];
const source = new URL("../patches/mathblaster/game.s", import.meta.url);

// This Disk Copy 4.2 image has an 84-byte header, 1600 linear ProDOS blocks
// and 12 tag bytes per block at the end. All resources used here are saplings.
function resources(image) {
  if (createHash("sha256").update(image).digest("hex") !== sha256)
    throw new Error("expected the Math Blaster Plus 3.7 /MATH.0 Disk Copy image (SHA-256 mismatch)");
  const volume = Buffer.from(image.buffer, image.byteOffset + 84, 819200);
  const block = n => volume.subarray(n * 512, (n + 1) * 512);
  const files = new Map();
  function directory(first, prefix) {
    for (let n = first; n; n = block(n).readUInt16LE(2)) {
      for (let i = n === first ? 1 : 0; i < 13; i++) {
        const entry = block(n).subarray(4 + 39 * i);
        const name = prefix + entry.toString("ascii", 1, 1 + (entry[0] & 15));
        const key = entry.readUInt16LE(17);
        if (entry[0] >> 4 === 13) directory(key, `${name}/`);
        if (entry[0] >> 4 !== 2) continue;
        const index = block(key);
        const data = Buffer.alloc(entry.readUIntLE(21, 3));
        for (let j = 0; j * 512 < data.length; j++)
          block(index[j] | index[j + 256] << 8).copy(data, j * 512);
        files.set(name, data);
      }
    }
  }
  directory(2, "");
  return files;
}

// Each worksheet has 40 slots of 16 symbols, then two 40-byte prompt tables.
// Bit 7 marks both blanks. Separate them at '=' and omit operator padding,
// retaining spaces inside mixed numbers. The runtime indexes 14-byte records.
export function worksheet(data, name) {
  if (data.length !== 721 || !data[0] || data[0] > 40) throw new Error(`bad worksheet: ${name}`);
  const records = [];
  for (let i = 0; i < data[0]; i++) {
    let result = data[641 + i], missing = data[681 + i];
    const row = data.subarray(1 + 16 * i, 17 + 16 * i);
    const end = row.indexOf(255), eq = row.indexOf(10);
    if (eq < 1 || end <= eq) throw new Error(`${name} #${i + 1}: incomplete equation`);
    const symbols = [];
    for (let j = 0; j < end; j++) {
      const token = row[j] & 127;
      if (token > 19) throw new Error(`${name} #${i + 1}: unknown symbol`);
      if (row[j] === 19) continue;
      symbols.push(token | (row[j] & 128 ? (j < eq ? 128 : 64) : 0));
    }
    // REV.1 #21/#22 are subtraction with a missing subtrahend. REV.3 #19
    // transposed the dividend and divisor: ask for the dividend of 0 / 3.
    if (name === "REV.1" && (i === 20 || i === 21)) [result, missing] = [3, 5];
    if (name === "REV.3" && i === 18) {
      symbols.splice(0, 3, 128, 18, 3);
      missing = 12;
    }
    const answerSize = symbols.filter(t => t & 64).length;
    if (symbols.length > 11 || !symbols.some(t => t & 128) || !answerSize || answerSize > 7)
      throw new Error(`${name} #${i + 1}: invalid answer fields`);
    const record = Buffer.alloc(14, 255);
    record.set([result, missing, ...symbols]);
    records.push(record);
  }
  return records;
}

// GETPIC writes 80 columns of 192 bytes, alternating auxiliary and main
// memory. High-bit literals or count/value pairs, seven pixels per byte.
export function picture(data, monochrome = false) {
  const raw = Buffer.alloc(80 * 192);
  let pos = 0;
  for (let i = 0; i < data.length;) {
    const code = data[i++];
    const count = code & 128 ? 1 : code;
    const value = code & 128 ? code & 127 : data[i++];
    if (!count || value === undefined || pos + count > raw.length) throw new Error("bad picture run");
    raw.fill(value, pos, pos + count);
    pos += count;
  }
  if (pos !== raw.length) throw new Error("short picture");
  const pixel = (x, y) => raw[Math.floor(x / 7) * 192 + y] >> (x % 7) & 1;
  // Reduce the four-dot colour patterns to two HGR dots. The certificate
  // is line art: keep fine black strokes rather than interpreting as colour.
  const colours = [0, 0, 1, 1, 0, 2, 1, 3, 0, 1, 2, 3, 2, 3, 1, 3];
  const hgr = Buffer.alloc(40 * 192);
  for (let x = 0; x < 280; x += 2) {
    for (let y = 0; y < 192; y++) {
      const lo = pixel(2 * x, y) | pixel(2 * x + 1, y) << 1;
      const hi = pixel(2 * x + 2, y) | pixel(2 * x + 3, y) << 1;
      const dots = monochrome ? Number(lo === 3) + 2 * Number(hi === 3) : colours[lo + 4 * hi];
      if (dots & 1) hgr[Math.floor(x / 7) * 192 + y] |= 1 << (x % 7);
      if (dots & 2) hgr[Math.floor((x + 1) / 7) * 192 + y] |= 1 << ((x + 1) % 7);
    }
  }
  return hgr;
}

// Repack the mixed-mode pictures: a high bit introduces a repeat count.
function pack(pixels, top) {
  const out = [];
  for (let x = 0; x < 40; x++) {
    const start = x * 192 + top;
    for (let i = start; i < start + 160;) {
      let n = 1;
      while (n < 127 && i + n < start + 160 && pixels[i + n] === pixels[i]) n++;
      if (n > 1) out.push(128 + n);
      out.push(pixels[i]);
      i += n;
    }
  }
  return Buffer.from(out);
}

// Toolkit bitmaps have a 16-byte descriptor and packed 7-bit scanlines.
function sprite(sheet, offset, x, width, columns, height, digit = false) {
  const stride = sheet.readUInt16LE(offset + 6);
  const scale = digit ? 2 : 1;
  const bytes = Buffer.alloc(columns * height * scale);
  const pixels = digit ? Math.min(width, 11) : columns * 7;
  const indent = Math.floor((columns * 7 - pixels) / 2);
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < pixels; i++) {
      const from = x + Math.floor(i * width / pixels);
      const to = x + Math.floor((i + 1) * width / pixels);
      for (let bit = from; bit < to; bit++) {
        if (sheet[offset + 16 + y * stride + Math.floor(bit / 7)] & 1 << (bit % 7)) {
          const p = y * columns * scale + Math.floor((i + indent) / 7);
          bytes[p] |= 1 << ((i + indent) % 7);
          if (digit) bytes[p + columns] = bytes[p];
        }
      }
    }
  }
  return bytes;
}

const scanline = y => 0x2000 + (y & 7) * 1024 + (y >> 3 & 7) * 128 + (y >> 6) * 40;
const stringAt = (data, i) => data.toString("ascii", i + 1, i + 1 + data[i]);

export function buildProgram(image) {
  return buildGame(resources(image));
}

export function buildGame(files) {
  const chunks = [];
  let next = 0x4000;
  const symbols = {};
  function put(name, data) {
    const address = next;
    if (name) symbols[name] = address;
    chunks.push(Buffer.from(data));
    next += data.length;
    return address;
  }
  function pointers(name, addresses) {
    put(name, addresses.flatMap(a => [a & 255, a >> 8]));
  }
  const text = s => put(null, Buffer.from(s.toUpperCase() + "\0", "ascii"));
  const labels = files.get("TK.DATA");
  pointers("subjects", [0x82b, 0x834, 0x840, 0x84f, 0x858, 0xa1c].map(i => text(stringAt(labels, i))));
  pointers("activities", [0x94f, 0x959, 0x962, 0x96b, 0xbb3].map(i => text(stringAt(labels, i))));
  const messages = files.get("MBPTEXT");
  const prompts = [];
  for (let i = 0; prompts.length < 50; i += messages[i] + 1)
    prompts.push(stringAt(messages, i).replace(" <Return>", ""));
  pointers("praise", [2, 3, 4, 7, 8, 13, 16, 17].map(i => text(prompts[i])));
  symbols.TRY_AGAIN = text(prompts[0]);
  symbols.REVEAL = text(prompts[1]);
  const used = new Set();
  const sets = [];
  for (const subject of subjects) {
    for (let stage = 1; stage <= 6; stage++) {
      const name = `${subject}.${stage}`;
      const records = worksheet(files.get(`DATA/${name}`), name);
      for (const row of records) {
        used.add(row[0]);
        used.add(row[1]);
      }
      const address = put(null, Buffer.concat(records));
      // The rocket game needs four distinct results. ADD.6 only has three;
      // include an adjacent-stage distractor outside the playable deck.
      const pool = [...records];
      if (name === "ADD.6") {
        const extra = worksheet(files.get("DATA/ADD.5"), "ADD.5")[0];
        put(null, extra);
        pool.push(extra);
      }
      const answers = new Set(pool.map(row => row.filter(t => t !== 255 && (t & 64)).toString("hex")));
      if (answers.size < 4) throw new Error(`${name}: too few different rocket answers`);
      sets.push(address & 255, address >> 8, records.length, pool.length);
    }
  }
  put("sets", sets);
  pointers("prompts", Array.from({ length: 31 }, (_, i) => used.has(i) ? text(prompts[19 + i]) : 0));
  put("menu_pic", pack(picture(files.get("PICTURE0")), 14));
  put("certificate", pack(picture(files.get("MBP.CERT1"), true), 0));
  const digits = files.get("SPRITES1");
  const spans = [[0, 15], [19, 9], [32, 15], [51, 15], [70, 15], [89, 15], [108, 15],
    [127, 15], [146, 15], [165, 15], [184, 14], [202, 5], [211, 25], [239, 14],
    [257, 14], [275, 13], [289, 14], [305, 11], [321, 13]];
  const glyphs = spans.map(([x, width]) => put(null, sprite(digits, 0, x, width, 2, 9, true)));
  glyphs.push(put(null, Buffer.alloc(36))); // space replaces a hidden mixed-number underline
  pointers("glyphs", glyphs);
  const game = files.get("SPRITES2");
  pointers("rockets", [2191, 2437, 2775, 3205].map(i =>
    put(null, sprite(game, i, 0, game.readUInt16LE(i + 12), 5, 46))));
  put("walker", sprite(game, 0, 144, 38, 3, 18));
  put("jumper", sprite(game, 3797, 150, 36, 3, 22));
  put("ship", sprite(files.get("GOODIES"), 0, 0, 82, 6, 15));
  if (next > 0x9000) throw new Error(`data overlaps BASIC ROM by ${next - 0x9000} bytes`);

  const code = assembleGame(symbols);
  const prg = Buffer.alloc(next - 0x0800);
  prg.set(code.bytes);
  const title = picture(files.get("ENTRY.PIC"));
  for (let y = 0; y < 192; y++)
    for (let x = 0; x < 40; x++) prg[scanline(y) - code.org + x] = title[x * 192 + y] | 128;
  prg.set(Buffer.concat(chunks), 0x4000 - code.org);
  return { prg, symbols: code.symbols };
}

function assembleGame(addresses) {
  const definitions = Object.entries(addresses).map(([name, addr]) => `${name} = ${addr}`);
  const lines = Array.from({ length: 192 }, (_, y) => scanline(y));
  const sourceText = fs.readFileSync(source, "utf8");
  const code = assemble([...definitions, sourceText,
    `row_lo: .byte ${lines.map(a => a & 255)}`,
    `row_hi: .byte ${lines.map(a => a >> 8)}`].join("\n"));
  if (code.org !== 0x0800 || code.org + code.bytes.length > 0x2000)
    throw new Error("game must fit at $0800 below the display");
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [disk, dir] = process.argv.slice(2);
  if (!disk || !dir) throw new Error("usage: node port-mathblaster.mjs <disk> <output-dir>");
  const { prg } = buildProgram(fs.readFileSync(disk));
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, PRG);
  fs.writeFileSync(out, prg, { flag: "wx" });
  console.log(`Wrote ${out} (${prg.length} bytes). Copy to FAT32, then BRUN ${PRG} 0800`);
}
