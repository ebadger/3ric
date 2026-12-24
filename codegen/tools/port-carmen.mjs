// node codegen/tools/port-carmen.mjs <educational or one game folder> <output-dir>
// The source archives and card folders belong to the player. Never publish them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { assemble } from "./asm6502.mjs";
import { fletcher } from "./port-wizardry1.mjs";
import { unpack } from "./carmen/shrinkit.mjs";
import { readDos33Image } from "./ultima2/dos33.mjs";

const patches = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches");
const source = name => fs.readFileSync(path.join(patches, "carmen", name + ".s"), "utf8");
const define = values => Object.entries(values).map(([key, value]) => `${key} = $${value.toString(16)}\n`).join("");
const data = bytes => ".byte " + [...bytes].join(",") + "\n";
const sha = bytes => createHash("sha256").update(bytes).digest();
const round = (n, unit) => Math.ceil(n / unit) * unit;

function checked(dir, name, digest) {
  const bytes = fs.readFileSync(path.join(dir, name));
  if (sha(bytes).toString("hex") !== digest) throw new Error(`${name}: unsupported edition or damaged archive`);
  return bytes;
}

// Align modules so a write can never share an SD sector with another module.
export class Pack {
  chunks = [Buffer.alloc(512)];
  pages = 2;
  add(bytes) {
    const start = this.pages;
    const padded = Buffer.alloc(round(bytes.length, 512));
    padded.set(bytes);
    this.chunks.push(padded);
    this.pages += padded.length / 256;
    return start;
  }
  build(driver, constants, writable = this.pages, tables = "") {
    const rom = fs.readFileSync(path.join(patches, "../../emulator/Data/badger6502.bin"));
    if (sha(rom).toString("hex") !== "fcea03683b77b7f113e6d8f0064ea8edbd6c75b04b472ec5c84de1c3a9f86435")
      throw new Error("unsupported 3RIC ROM; verify the SD, FAT and keyboard entry points");
    const [SUM1, SUM2] = fletcher(rom.subarray(0xe100, 0xf300));
    // Reuse only the interrupt prefix, not the Pascal BIOS disk entry.
    const resident = assemble(define({ BANKSIG_VALUE: 0, SHIM_DISK: 0xe000 }) + source("../wizardry1/resident"));
    const { NMI_ENTRY, IRQ_ENTRY, RAM_MODE, DISK_ENTRY } = resident.symbols;
    const io = assemble(define({ RAM_MODE, PAGES: this.pages, WRITABLE: writable }) + source("io"));
    const { FIRST, POS, ADDR, COUNT, LOAD_PAGES, READ, STORE } = io.symbols;
    const game = assemble(define({ POS, ADDR, COUNT, LOAD_PAGES, READ, STORE, ...constants }) + driver + "\n" + tables);
    const pack = Buffer.concat(this.chunks);
    const signature = sha(pack).subarray(0, 16);
    pack.set(signature);
    const loader = assemble(define({ SUM1, SUM2, FIRST, NMI_ENTRY, IRQ_ENTRY, START: game.symbols.START,
      SECTORS: this.pages / 2, PAGES: this.pages, DRIVER_ORG: game.org, DRIVER_PAGES: Math.ceil(game.bytes.length / 256) })
      + source("loader") + "\n" + data(signature) + "io_image:\n.res 512\ninterrupts:\n.res 256\ndriver:\n");
    if (io.bytes.length > 512 || DISK_ENTRY - resident.org > 256 || game.org + round(game.bytes.length, 256) > constants.LIMIT)
      throw new Error(`resident too large (I/O ${io.bytes.length}, driver ${game.bytes.length})`);
    const prg = Buffer.alloc(loader.bytes.length + round(game.bytes.length, 256));
    prg.set(loader.bytes);
    prg.set(io.bytes, loader.symbols.IO_IMAGE - loader.org);
    prg.set(resident.bytes.subarray(0, DISK_ENTRY - resident.org), loader.symbols.INTERRUPTS - loader.org);
    prg.set(game.bytes, loader.symbols.DRIVER - loader.org);
    return { "CARM0800.PRG": prg, "CASES.DAT": pack };
  }
}

function world(dir) {
  const front = gunzipSync(checked(dir, "carmenworld1.dsk.gz", "9ca506493a8a79f3908af1c0a7a676a77b6a8cf29f27edc46a6f1cdff6d2cdc2"));
  const back = gunzipSync(checked(dir, "carmenworld2.dsk.gz", "e5fd08f665c32c0203c5e9a694038229a26744a6c215fe56d9db16d5375f569f"));
  const pack = new Pack();
  const title = readDos33Image(front).files.find(f => f.name === "TITLE").data;
  // START saved pages $00-$BF, alternate $D0-$DF, then $D0-$FF
  // in order from track $12. The custom disk driver at $F000 is replaced.
  const snapshot = front.subarray(0x12000);
  const SNAP = pack.add(snapshot);
  const TITLE = pack.add(title);
  const DISK = pack.add(back);
  return pack.build(source("world"), { SNAP, TITLE, DISK, LIMIT: 0xf500 }, DISK + 0x220);
}

function europe(dir) {
  const files = unpack(checked(dir, "Carmen.Europe.SHK", "471b6f5575e53e1ad9f2eb14ad1a97e0bf5411c0ab67e99948b3d306658ff796"));
  const pack = new Pack();
  const system = files.get("CSA.SYSTEM"), b = files.get("B"), c = files.get("C");
  const bank = Buffer.alloc(0x3000);
  bank.set(c);
  bank.set(files.get("E"), 0x2300);
  bank.set(files.get("D"), 0x2a00);
  const alt = Buffer.alloc(4096);
  alt.set(files.get("J"));
  alt.set(files.get("K"), 0x800);
  const constants = { BANK: pack.add(bank), ALT: pack.add(alt), INIT: pack.add(system.subarray(0x43f, 0x47c)), LIMIT: 0x2000 };
  const loads = [];
  function load(bytes, dest, pages = Math.ceil(bytes.length / 256)) {
    const start = pack.add(bytes);
    loads.push(start & 255, start >> 8, dest, pages);
  }
  // CSA.SYSTEM cached these eleven modules in auxiliary RAM. Preserve
  // the game's own destination and page-count tables, but stream from SD.
  [..."OPQRSTUVWXL"].forEach((name, i) => load(files.get(name), c[0xc52 + i], c[0xc5d + i]));
  for (const name of "MNI") load(files.get(name), { M: 0x60, N: 0x87, I: 0xa7 }[name]);
  const records = files.get("SIDE.2:DATA");
  const cities = [];
  for (let i = 0; i < 34; i++) {
    const offset = records.readUIntLE(3 * i, 3);
    const length = records.readUIntLE(3 * i + 3, 3) - offset;
    const split = records.readUInt16LE(offset);
    const start = pack.add(records.subarray(offset + 2, offset + split));
    const tail = pack.add(Buffer.concat([records.subarray(offset + split, offset + length), Buffer.of(0)]));
    cities.push(start & 255, start >> 8, (split - 2) & 255, (split - 2) >> 8,
      tail & 255, tail >> 8, (length - split + 1) & 255, (length - split + 1) >> 8);
  }
  const writable = pack.pages;
  for (const name of "FGH") load(files.get(name), { H: 0x87, F: 12, G: 13 }[name]);
  return pack.build(source("europe"), constants, writable, "text_copy:\n" + data(b.subarray(0x310, 0x35b))
    + "modules:\n" + data(loads) + "cities:\n" + data(cities));
}

// /C4 is a flat 800K ProDOS volume of seedling and sapling files.
function time(dir) {
  const disk = unpack(checked(dir, "CARMENTIME.SDK", "e1e6be47247c9017ad4efae8b1d641afd5dd6913eb1351decde4b5424dd7ddfb")).get("C4");
  const files = new Map();
  for (let block = 2; block; block = disk.readUInt16LE(block * 512 + 2)) {
    for (let i = block === 2 ? 1 : 0; i < 13; i++) {
      const e = block * 512 + 4 + i * 39;
      if (!disk[e]) continue;
      const name = disk.toString("ascii", e + 1, e + 1 + (disk[e] & 15));
      if (name !== "STARTUP" && disk[e + 16] !== 6) continue;
      const bytes = Buffer.alloc(disk.readUIntLE(e + 21, 3));
      const key = disk.readUInt16LE(e + 17);
      for (let n = 0; n * 512 < bytes.length; n++) {
        const p = key * 512 + n;
        const ptr = disk[e] >> 4 === 1 ? key : disk[p] + disk[p + 256] * 256;
        if (ptr) disk.copy(bytes, n * 512, ptr * 512, ptr * 512 + 512);
      }
      files.set(name, bytes);
    }
  }
  // STARTUP is machine code. Reproduce its relocation, not the BASIC.SYSTEM
  // front end. Use the guest's real $0E98 parameter blocks for file requests.
  const startup = files.get("STARTUP");
  startup[0xb98] = 0x4c;
  startup.set([0x4c, 0x20, 0xbf], 0x866); // quit without reinstalling /RAM
  files.get("LL").set([0x4c, 0x73, 0x56]); // no ProDOS RAM disk to disconnect
  files.get("C5").set([0x4c, 0x02, 0xa9], 0x8f1); // choose keyboard, not open paddle inputs
  const auxMoves = {
    STARTUP: [0xef7, 0xf11, 0xf54],
    C4: [0x220, 0x253],
    C42: [0x94e, 0xdea, 0xfac, 0x1060],
    C5: [0x375, 0x55d, 0x89e, 0x172b, 0x1745, 0x175f, 0x1779],
  };
  for (const [name, offsets] of Object.entries(auxMoves)) {
    const bytes = files.get(name);
    for (const i of offsets) {
      if (![0x20, 0x4c].includes(bytes[i]) || bytes.readUInt16LE(i + 1) !== 0xc311)
        throw new Error(`${name}: expected AUXMOVE at offset ${i}`);
      bytes.writeUInt16LE(0xbf11, i + 1);
    }
  }
  const pack = new Pack();
  const BOOT = pack.add(Buffer.concat([startup.subarray(0x500, 0xd00), Buffer.alloc(0x500), startup.subarray(0xd00)]));
  files.delete("STARTUP");
  files.set("C4S", Buffer.alloc(24 * 512));
  const table = [];
  const writableNames = ["C4ROS", "HFF", "C4S"];
  function add(name, bytes) {
    const start = pack.add(bytes);
    table.push(name.length, ...Buffer.from(name.padEnd(7)), start & 255, start >> 8, bytes.length & 255, bytes.length >> 8);
  }
  for (const [name, bytes] of files) if (!writableNames.includes(name)) add(name, bytes);
  const writable = pack.pages;
  for (const name of writableNames) add(name, files.get(name));
  const AUX = pack.add(Buffer.alloc(65536));
  return pack.build(source("time"), { BOOT, AUX, LIMIT: 0xdf00 }, writable, "files:\n" + data([...table, 0]));
}

// Applesoft STORE writes the scalar and array tables followed by a descending
// string heap. Relocate its descriptors together, retaining the in-game indices.
function scenario(src) {
  const out = Buffer.alloc(0x2b00);
  out.set(src);
  const base = 0x9600 - src.length;
  const integer = pos => src[pos] ? (128 + src[pos + 1]) >> (136 - src[pos]) : 0;
  out.set([integer(21), integer(28), integer(35), integer(49), integer(14), integer(154)]);
  for (const [start, count] of [[444, 36], [559, 36], [676, 72], [899, 17], [957, 7], [987, 14], [1038, 56], [1215, 21]]) {
    for (let i = start; i < start + count * 3; i += 3) {
      if (!src[i]) continue;
      const offset = src.readUInt16LE(i + 1) - base;
      if (offset < 1278 || offset + src[i] > src.length) throw new Error("invalid scenario string");
      out.writeUInt16LE(0x6b00 + offset, i + 1);
    }
  }
  return out;
}

function hell(dir) {
  const files = unpack(checked(dir, "WHCS.SHK", "8726873b6083e4a32417d11b73f91e4f95392d152092b7bd1cf411480d0fefec"));
  const pack = new Pack();
  const sc = name => files.get("WIHICS.SCEN:" + name);
  const ml = files.get("WIHICS.ML");
  ml[0x1cf] = 0x60; // draw a glyph without forwarding it to BASIC.SYSTEM
  const ML = pack.add(ml);
  const records = [];
  function add(bytes) {
    const start = pack.add(bytes);
    records.push(start & 255, start >> 8, bytes.length & 255, bytes.length >> 8);
  }
  for (let i = 0; i < 40; i++) add(files.get("WIHICS.SCR:SCRIPT" + i));
  const names = sc("LIST").toString("ascii").trim().split("\r").slice(1);
  let tables = "scenarios:\n" + data(Buffer.from(names.join("\r") + "\0"));
  for (const n of [1, 2]) {
    const info = sc("INFO" + n);
    const offset = info.readUInt16LE(57) + info.length - 0x9600;
    tables += `info${n}:\n` + data([...info.subarray(offset, offset + info[56]), 0]);
    add(scenario(sc("GAME" + n)));
  }
  for (const n of [1, 2]) {
    for (let i = 0; i <= 6; i++) {
      const portrait = sc("PORTRAIT" + n).subarray(i * 720, (i + 1) * 720);
      const text = sc("DOSSIER" + (i ? `${n}.${i}` : "0")).toString("ascii").replace(/^"/gm, "");
      add(Buffer.concat([portrait, Buffer.from(text + "\0")]));
    }
  }
  const writable = pack.pages;
  add(scenario(sc("SAVED.GAME")));
  return pack.build(source("hell"), { ML, LIMIT: 0xbf00 }, writable, tables + "records:\n" + data(records));
}

export const editions = {
  WORLD: ["the_world_is_carmen_sandiego", world],
  EUROPE: ["europe_is_carmen_sandiego", europe],
  TIME: ["time_is_carmen_sandiego", time],
  HELL: ["hell_is_carmen_santiago", hell],
};

export function convert(input, out) {
  const selected = Object.entries(editions).filter(([, [suffix]]) => path.basename(input) === "where_in_" + suffix);
  const jobs = (selected.length ? selected : Object.entries(editions)).map(([folder, [suffix, build]]) => {
    const dest = path.join(out, folder);
    if (fs.existsSync(dest)) throw new Error(`${dest} exists; keep your saves and choose a new destination`);
    const dir = selected.length ? input : path.join(input, "where_in_" + suffix);
    return { folder, dest, files: build(dir) };
  });
  fs.mkdirSync(out, { recursive: true });
  for (const { folder, dest, files } of jobs) {
    fs.mkdirSync(dest);
    for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dest, name), bytes, { flag: "wx" });
    console.log(`${dest}: CD ${folder}  then  BRUN CARM0800.PRG 0800`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4) throw new Error("usage: node port-carmen.mjs <educational or one game folder> <output-dir>");
  convert(path.resolve(process.argv[2]), path.resolve(process.argv[3]));
}
