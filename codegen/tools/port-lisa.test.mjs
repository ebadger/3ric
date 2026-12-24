// After web/build.ps1: node codegen/tools/port-lisa.test.mjs
// Set LISA_DISK to the owner's lisa.gz to also exercise the real editor and assembler.
import assert from "node:assert/strict";
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import harness from "./harness.cjs";
import { assemble } from "./asm6502.mjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { buildGlue, buildPrg, PRG } from "./port-lisa.mjs";

const { loader, resident, pages } = buildGlue();
const r = resident.symbols;
const read = (vm, address, count) => Uint8Array.from({ length: count }, (_, i) => vm.peek(address + i));
const screen = s => s.textScreen().join("\n").trimEnd();

function type(s, line, cycles = 500_000) {
  for (const ch of line + "\r") {
    s.vm.keyDown(ch.charCodeAt(0));
    s.vm.runCycles(80_000);
  }
  s.vm.runCycles(cycles);
  return s.vm.drainOutput();
}

async function boot(sd) {
  const s = await harness.boot({ sd });
  assert.match(type(s, "CD LISA", 3e6), /OK/);
  type(s, `BRUN ${PRG} 0800`, 45e6);
  return s;
}

assert.throws(() => buildPrg(new Uint8Array(143360)), /DOS 3.3 catalog/);

// Only stand in for LISA's command input, scan-end and message routines.
// The production loader, adapter, ROM and SPI card do the actual file I/O.
const stub = assemble(`
  .org $6000
  jmp $6003
  bra $6003
  .org $61a9
  ldy #0
  rts
  .org $6238
  rts
  .org $6883
  jmp $6003
`);
const fixture = new Uint8Array((pages + 1) * 256);
fixture.set(loader.bytes);
fixture.set(stub.bytes, 256);
fixture.set(resident.bytes, 256 + resident.org - 0x6000);

const source = Buffer.alloc(4097);
for (let i = 0; i < 64; i++) {
  const line = source.subarray(i * 64, i * 64 + 64);
  line.fill(65 + i % 26);
  line.set([63, 59]);
  line[63] = 13;
}
source[4096] = 255;

// Work directly on SDSP records, including on the multi-GB logical cards.
function card(sectorsPerCluster, totalSectors, slots) {
  const folder = { [PRG]: fixture, EMPTY: new Uint8Array(), "BAD.LIS": Uint8Array.of(2, 59, 13, 0),
                   "BIG.LIS": new Uint8Array(8193) };
  for (let i = 6; i < slots; i++) folder[`F${i}`] = new Uint8Array();
  const sd = Buffer.from(buildSparseFat32({ LISA: folder }, { sectorsPerCluster, totalSectors,
    fragment: [PRG], reservedBits: [PRG] }));
  const sectors = new Map();
  for (let i = 16; i < sd.length; i += 516)
    sectors.set(sd.readUInt32LE(i), sd.subarray(i + 4, i + 516));
  const part = sectors.get(0).readUInt32LE(0x1be + 8);
  const bpb = sectors.get(part);
  const fat = part + bpb.readUInt16LE(14);
  const mirror = fat + bpb.readUInt32LE(36);
  const data = mirror + bpb.readUInt32LE(36);
  const dir = data + sectorsPerCluster; // root = cluster 2, LISA = cluster 3
  assert.equal(sectors.get(dir).toString("ascii", 64, 75), "LISA0800PRG");
  return { sd, sectors, fat, mirror, data, dir };
}

async function driver(sd) {
  const { vm } = await boot(sd);
  assert.equal(vm.pc(), r.WARM, "BRUN installed the test driver");
  const writes = [];
  vm.addBreakpoint(r.WARM);
  vm.addBreakpoint(r.OK);
  vm.addBreakpoint(r.WRITE_SD);
  vm.addBreakpoint(r.PRINT);
  function command(pc, name, error) {
    vm.loadData(r.LINE, Buffer.from(name + "\r"));
    vm.setPC(pc);
    for (let i = 0; i < 50; i++) {
      vm.runCycles(150e6);
      if (vm.pc() !== r.WRITE_SD) break;
      const lba = Buffer.from(read(vm, r.LBA, 4)).readUInt32LE();
      const ptr = Buffer.from(read(vm, r.BUFFER, 2)).readUInt16LE();
      writes.push({ lba, data: Buffer.from(read(vm, ptr, 512)) });
      vm.step();
    }
    assert.equal(vm.pc(), error ? r.PRINT : r.OK, `${name}: ${vm.drainOutput()}`);
    if (error) {
      const ret = Buffer.from(read(vm, 0x101 + vm.sp(), 2)).readUInt16LE();
      assert.equal(Buffer.from(read(vm, ret + 1, error.length)).toString(), error);
    }
  }
  function save(name, error) {
    vm.poke(r.ENDPTR, 0);
    vm.poke(r.ENDPTR + 1, 0x28);
    command(r.SAVE_SOURCE, name, error);
  }
  vm.loadData(r.SOURCE, source);
  return { vm, writes, save, load: (name, error) => command(r.LOAD_SOURCE, name, error) };
}

for (const [spc, total, slots] of [[1, 4063134, 15], [1, 131072, 17],
                                  [8, 600000, 15], [64, 4300000, 17]]) {
  const { sd, sectors, fat, mirror, data, dir } = card(spc, total, slots);
  const lastSlot = spc === 1 && slots === 15;
  if (lastSlot) assert.equal(dir, 0xffff, "READ_NEXT must carry through two bytes");
  if (spc === 64) sectors.get(dir)[3 * 32] = 0xe5; // deleted before BAD.LIS
  const slot = spc === 64 ? 3 : slots;
  const free = [];
  for (let c = 2; c < 128 && free.length < Math.ceil(9 / spc); c++)
    if (!sectors.get(fat).readUInt32LE(c * 4)) free.push(c);
  for (const copy of [fat, mirror]) {
    if (lastSlot) sectors.get(copy).writeUInt32LE(0x0ffffff8, 3 * 4);
    sectors.get(copy).writeUInt32LE(0xa0000000, free[0] * 4);
  }
  const { vm, writes, save, load } = await driver(sd);
  save("BAD", "FILE EXISTS");
  assert.equal(writes.length, 0);
  save("DEMO");

  // Compare every target and its contents with the original sparse card.
  // No extra sector (even one in another file) may be touched.
  const dirLba = dir + Math.floor(slot / 16);
  assert.equal(writes.at(-1).lba, dirLba);
  const actual = new Map(writes.map(w => [w.lba, w.data]));
  assert.equal(writes.length, 9 + free.length * 2 + 1);
  assert.equal(actual.size, 12);
  const expectedFat = Buffer.from(sectors.get(fat));
  free.forEach((c, i) => {
    const link = free[i + 1] ?? 0x0fffffff;
    expectedFat.writeUInt32LE(link + (i ? 0 : 0xa0000000), c * 4);
  });
  for (const copy of [fat, mirror]) assert.deepEqual(actual.get(copy), expectedFat);
  const expectedDir = Buffer.from(sectors.get(dirLba));
  const entry = (slot % 16) * 32;
  expectedDir.fill(0, entry, entry + 32);
  expectedDir.write("DEMO    LIS", entry);
  expectedDir[entry + 11] = 0x20;
  expectedDir.writeUInt16LE(free[0], entry + 26);
  expectedDir.writeUInt32LE(source.length, entry + 28);
  assert.deepEqual(actual.get(dirLba), expectedDir);
  for (let i = 0; i < 9; i++) {
    const sector = Buffer.alloc(512);
    source.copy(sector, 0, i * 512, (i + 1) * 512);
    const cluster = free[Math.floor(i / spc)];
    assert.deepEqual(actual.get(data + (cluster - 2) * spc + i % spc), sector);
  }

  writes.length = 0;
  vm.loadData(r.SOURCE, new Uint8Array(source.length));
  load("DEMO");
  for (const name of ["BAD", "BIG"]) load(name, "BAD SOURCE FILE");
  load("MISSING", "SOURCE NOT FOUND");
  assert.deepEqual(Buffer.from(read(vm, r.SOURCE, source.length)), source, "reload and failed loads");
  save("DEMO", "FILE EXISTS");
  if (lastSlot) save("OTHER", "DIRECTORY FULL");
  for (const name of ["TOOLONG99", "*", "A.B"]) save(name, "USE 1-8");
  assert.equal(writes.length, 0, "failed commands did not write any sector");
  vm.delete();
  console.log(`PASS LISA storage: ${spc} sector(s)/cluster, directory LBA $${dirLba.toString(16)}`);
}

{
  const { sd, sectors, dir } = card(8, 600000, 15);
  sectors.get(dir + 1)[0] = 65; // stale slot past end marker
  const { vm, writes, save } = await driver(sd);
  save("DEMO", "DIRECTORY FULL");
  assert.equal(writes.length, 0);
  vm.delete();
}

{
  // Keep the real files readable, but leave no free link in the scan range.
  const { sd, sectors, fat } = card(1, 131072, 6);
  const first = sectors.get(fat);
  for (let i = 0; i < 512; i += 4)
    if (!first.readUInt32LE(i)) first.writeUInt32LE(0x0fffffff, i);
  const rest = Buffer.alloc(511 * 516, 0xff);
  for (let i = 0; i < 511; i++) rest.writeUInt32LE(fat + 1 + i, i * 516);
  sd.writeUInt32LE(sd.readUInt32LE(12) + 511, 12);
  const { vm, writes, save } = await driver(Buffer.concat([sd, rest]));
  save("DEMO", "NO FREE CLUSTERS");
  vm.poke(0xcc1d, 1); // simulate a short mounted FAT
  save("DEMO", "NEED STANDARD FAT32");
  assert.equal(writes.length, 0);
  vm.delete();
  console.log("PASS LISA storage: stale directory, exhausted scan range and short FAT refused");
}

if (process.env.LISA_DISK) {
  const disk = fs.readFileSync(process.env.LISA_DISK);
  const program = buildPrg(disk);
  const raw = disk[0] === 0x1f ? gunzipSync(disk) : disk;
  assert.deepEqual(buildPrg(raw), program);
  const altered = Buffer.from(raw);
  const offset = altered.indexOf(Buffer.from([0x4c, 0x6e, 0x66, 0x4c, 0x2f, 0x60]));
  assert.ok(offset >= 0);
  altered[offset] ^= 1;
  assert.throws(() => buildPrg(altered), /ASM.CODE/);

  const s = await boot(buildSparseFat32({ LISA: { [PRG]: program } }));
  const { vm } = s;
  assert.match(screen(s), /VERSION 2\.5D[^]*3RIC DOS - \? FOR HELP/);
  const lines = (...commands) => { for (const line of commands) type(s, line); };
  lines("I", " BADOP #0");
  assert.match(screen(s), /ILLEGAL MNEMONIC/);
  lines(" ORG $0800", " LDX #$03", "LOOP DEX", " BNE LOOP", " LDA #$41",
        " STA $C100", " RTS", " END", ".", "A");
  const expected = [0xa2, 3, 0xca, 0xd0, 0xfd, 0xa9, 0x41, 0x8d, 0, 0xc1, 0x60];
  assert.deepEqual([...read(vm, 0x800, expected.length)], expected);
  assert.equal(type(s, "RUN"), "A");
  lines("M 5", " LDA #$42", "\x05");
  type(s, "SAVE DEMO", 8e6);
  assert.match(screen(s), /!SAVE DEMO\nOK/);
  lines("Q");
  vm.reset();
  vm.runCycles(4e6);
  assert.match(type(s, "CD LISA", 3e6), /OK/);
  type(s, `BRUN ${PRG} 0800`, 45e6);
  type(s, "LOAD DEMO", 4e6);
  lines("L");
  assert.match(screen(s), /LOOP +DEX[^]*LDA #\$42/);
  assert.equal(type(s, "RUN"), "B", "reloaded edited source runs on the guest");
  lines("M 7", " BRK", ".");
  type(s, "WRITE DEMO0800", 8e6);
  assert.match(screen(s), /START \$0800\nOK/);
  lines("I 7", " LDA MISSING", ".", "WRITE BAD0800", "C");
  assert.match(screen(s), /UNDEFINED SYMBOL[^]*NO VALID OBJECT/);
  lines("D 7", "M 1", " ORG $17FF", ".", "WRITE OVERFLOW");
  assert.match(screen(s), /USE ORG/);
  lines("M 1", " ORG $1000", ".", "I 3", " ORG $1000", ".", "WRITE REWIND");
  assert.match(screen(s), /!WRITE REWIND[^]*USE ORG/);
  lines("D 3", "A");
  assert.match(screen(s), /START \$1000/);
  lines("Q");
  const dir = type(s, "DIR", 3e6);
  assert.match(dir, /DEMO +LIS[^]*DEMO0800 PRG \$0000000B/);
  assert.doesNotMatch(dir, /BAD0800|OVERFLOW|REWIND/);
  vm.loadData(0x800, new Uint8Array(expected.length));
  assert.match(type(s, "BRUN DEMO0800.PRG 0800", 5e6), /\rB\r080C- +A=42/);
  vm.delete();
  console.log("PASS LISA 2.5D: edit, assemble, run, save, relaunch, load, write and DOS BRUN");
}
