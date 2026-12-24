// Run after web/build.ps1. CARMENUSA_DISKS adds the owner's actual game.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { buildFolder, buildLoader, loadDisks } from "./port-carmenusa.mjs";

const { loader, prg } = buildLoader();
const bytes = (vm, addr, n) => Buffer.from(Array.from({ length: n }, (_, i) => vm.peekMapped(addr + i)));

function until(vm, pc) {
  vm.clearBreakpoints();
  if (vm.pc() === pc) vm.step();
  vm.addBreakpoint(pc);
  for (let i = 0; i < 1500 && !vm.breakpointHit(); i++) vm.run(50000);
  vm.clearBreakpoints();
  assert.equal(vm.pc(), pc, `expected $${pc.toString(16)}, got $${vm.pc().toString(16)}: ${vm.drainOutput()}`);
}

function launch(vm) {
  for (const command of ["CD CARMEN", "BRUN CARM0800.PRG 0800"]) {
    for (const ch of command) {
      vm.keyDown(ch.charCodeAt(0));
      vm.run(50000);
    }
    vm.keyDown(13);
    if (command.startsWith("CD")) for (let i = 0; i < 40; i++) vm.run(50000);
  }
  until(vm, 0x0800);
}

async function boot(files, options, editCard) {
  const sd = Buffer.from(buildSparseFat32({ CARMEN: files }, options));
  if (editCard) editCard(sd);
  const session = await harness.boot({ sd });
  launch(session.vm);
  return session;
}

// Exercise the real inline ABIs, including an all-skipped run, the two
// auxiliary sectors, a track boundary and the second half of a save block.
const probe = assemble(`
        .org $6000
        bit $C070               ; force a full NMI trip to the ROM
        nop
        lda $DFFF
        sta $400
        bit $C08B
        bit $C08B
        bit $C070
        nop
        lda $DFFF
        sta $401
        lda #$5A
        sta $00
        sta $B0
        lda #17
        sta $FA
        jsr $B300
        .byte $44
        .res 18
        jsr $B300
        .byte $04
        .res 15
        .byte $30,$31,$32
        jsr $B300
        .byte $04,$33
        .res 17
        jsr $B000
        .byte 21,11,$05,16
        jsr $B000
        .byte 22,12,$21,1
        lda $DFFF
        sta $402
        lda #$DB
        sta $0200
        lda #2
        ldx #0
        ldy #7
        jsr $B700
        lda $DFFF
        sta $403
        bit $C083
        bit $C083
        lda #11
        sta $5D
        lda #$AC
        ldx #0
fill:   sta $1000,x
        inx
        bne fill
        jsr $B71B
        jsr $B000
        .byte 0,8,$34,1
        lda #$EB
        sta $0300
        lda #3
        ldx #0
        ldy #8
        jsr $B700
        jsr $B000
        .byte 33,15,$35,18
        jsr $B000
        .byte 0,7,$47,1
        jsr $B000
        .byte 0,8,$48,1
        lda $FA
        sta $404
invalid:
        lda #35
        sta $FA
        jsr $B300
        .res 19
        bcc failed
        lda #13
        sta $5D
        jsr $B71B
        bcc failed
        lda #3
        ldx #1
        ldy #7
        jsr $B700
        bcc failed
        ldx #0
        ldy #6
        jsr $B700
        bcc failed
        ldy #9
        jsr $B700
        bcc failed
${[[0, 6, 1], [0, 9, 1], [5, 15, 1], [6, 16, 1], [6, 1, 0], [22, 12, 2], [23, 0, 1], [33, 14, 1], [33, 15, 19]]
  .map(([t, s, n]) => `        jsr $B000\n        .byte ${t},${s},$20,${n}\n        bcc failed`).join("\n")}
done:   bra done
failed: bra failed
`);

function fixture() {
  const data = Buffer.alloc(446 * 512);
  const save = Buffer.alloc(11 * 512, 0x77);
  data.write("CARMEN01");
  save.write("CARECS01");
  data.set(probe.bytes, 16 * 256);
  data[79 * 256 - 1] = 0xcc; // $DFFF in bank 2, bank 1 remains zero
  data.fill(0x3c, 261 * 256, 262 * 256);
  const firstPage = 262 + 18 * 18 + 15;
  for (let s = 0; s < 4; s++) data.fill(0xe0 + s, (firstPage + s) * 256, (firstPage + s + 1) * 256);
  return { "CARM0800.PRG": prg, "USA.DAT": data, "RECORDS.SAV": save };
}

for (const options of [
  { fragment: ["USA.DAT", "RECORDS.SAV"], reservedBits: ["USA.DAT"] },
  { sectorsPerCluster: 64, totalSectors: 4300000 },
]) {
  const { vm } = await boot(fixture(), options);
  until(vm, 0x6000);
  for (const signature of [0xcc, 0]) {
    until(vm, loader.symbols.RAM_MODE);
    assert.equal(vm.peekMapped(0xdfff), signature, "NMI sees the interrupted bank");
  }
  until(vm, probe.symbols.INVALID);
  const reads = vm.sdReadCount();
  until(vm, probe.symbols.DONE);
  assert.equal(vm.sdReadCount(), reads, "out-of-range requests issue no SD commands");
  assert.deepEqual(bytes(vm, 0x400, 4), Buffer.from([0xcc, 0, 0, 0]), "banks after NMIs, reads and write");
  assert.equal(vm.peek(0), 0x5a, "skipped destinations don't overwrite page zero");
  assert.equal(vm.peek(0xb0), 0x5a, "ROM SD scratch restored");
  assert.equal(vm.peek(0x404), 20);
  for (let i = 0; i < 4; i++)
    assert.deepEqual(bytes(vm, 0x3000 + 256 * i, 256), Buffer.alloc(256, 0xe0 + i));
  assert.equal(vm.peek(0x14ff), 0x3c, "last program sector, crossing T21 to T22");
  assert.equal(vm.peek(0x2100), 0x3c, "read starting at T22/S12");
  assert.deepEqual(bytes(vm, 0x3400, 256), Buffer.alloc(256, 0x77), "hall of fame not clobbered");
  assert.equal(vm.peek(0x4700), 0xdb, "roster persisted across score update and eviction");
  assert.equal(vm.peek(0x4800), 0xeb, "hall of fame persisted after eviction");
  const cases = Buffer.alloc(18 * 256, 0x77);
  cases.fill(0xac, 11 * 256, 12 * 256);
  assert.deepEqual(bytes(vm, 0x3500, cases.length), cases, "only the selected case changed");
  vm.delete();
}

// Keep the directory size correct while allocating too many or too few clusters.
function saveEntry(sd) {
  const entry = sd.indexOf("RECORDS SAV");
  assert.ok(entry >= 0);
  return entry;
}
const restoreSize = sd => sd.writeUInt32LE(11 * 512, saveEntry(sd) + 28);
for (const [message, change, editCard] of [
  ["CHECK USA.DAT", f => delete f["USA.DAT"]],
  ["CHECK USA.DAT", f => { f["USA.DAT"][0] ^= 1; }],
  ["CHECK RECORDS.SAV", f => { f["RECORDS.SAV"][0] ^= 1; }],
  ["CHECK RECORDS.SAV", f => { f["RECORDS.SAV"] = f["RECORDS.SAV"].subarray(0, -1); }],
  ["CHECK RECORDS.SAV", f => { f["RECORDS.SAV"] = f["RECORDS.SAV"].subarray(0, -512); }, restoreSize],
  ["CHECK RECORDS.SAV", f => { f["RECORDS.SAV"] = Buffer.concat([f["RECORDS.SAV"], Buffer.alloc(512)]); }, restoreSize],
  ["CHECK RECORDS.SAV", null, sd => { sd[saveEntry(sd) + 11] |= 1; }],
  ["WRONG ROM"],
]) {
  const files = fixture();
  if (change) change(files);
  const session = await boot(files, {}, editCard);
  if (message === "WRONG ROM") session.vm.poke(0xe300, session.vm.peek(0xe300) ^ 1);
  until(session.vm, loader.symbols.STOPPED);
  assert.ok(session.textScreen().join("\n").includes(message));
  session.vm.delete();
}
assert.throws(() => buildFolder({ front: Buffer.alloc(143360), back: Buffer.alloc(143360) }), /revision/);
console.log("PASS ROM DOS: fragmented and 32 KiB clusters, 18-sector reads, isolated saves and media refusals");

if (process.env.CARMENUSA_DISKS) {
  const disks = loadDisks(process.env.CARMENUSA_DISKS);
  const files = buildFolder(disks);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "carmenusa-"));
  try {
    fs.writeFileSync(path.join(dir, "bad.dsk.gz"), "invalid");
    fs.writeFileSync(path.join(dir, "large.dsk.gz"), gzipSync(Buffer.alloc(800 * 1024)));
    fs.writeFileSync(path.join(dir, "front.dsk"), disks.front);
    fs.writeFileSync(path.join(dir, "back.dsk.gz"), gzipSync(disks.back));
    const cli = () => spawnSync(process.execPath, [
      fileURLToPath(new URL("port-carmenusa.mjs", import.meta.url)), dir, dir,
    ], { encoding: "utf8" });
    const result = cli();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /Skipping bad.dsk.gz/);
    assert.match(result.stderr, /Skipping large.dsk.gz/);
    const save = path.join(dir, "CARMEN", "RECORDS.SAV");
    fs.writeFileSync(save, "keep");
    assert.notEqual(cli().status, 0);
    assert.equal(fs.readFileSync(save, "utf8"), "keep");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const { vm } = await boot(files);
  const input = 0xd590, pause = 0xe6ac, menu = 0xdaa2;
  function key(code, wait = menu) {
    vm.keyDown(code);
    until(vm, wait);
  }
  function signIn() {
    until(vm, 0x6758);
    key(32, input);
    assert.equal(vm.textMode(), 0);
    assert.equal(vm.lores(), 0);
    for (const ch of "AGENT") key(ch.charCodeAt(0), input);
    assert.equal(bytes(vm, 0x6360, 5).toString(), "AGENT");
  }
  signIn();
  key(13, input);
  key(89, input); // New detective: Y, Return
  key(13, pause);
  for (let i = 0; i < 3; i++) key(32, pause);
  key(32);
  const state = vm.peek(0x11);
  assert.ok(state >= 1 && state <= 51);
  const welcome = bytes(vm, 0x1d00, 32);
  assert.match(welcome.toString(), /^Welcome to /);
  const frame = vm.renderFrame().slice(); // renderFrame returns a live WASM view.
  key(13); // Investigate, first source
  key(13);
  assert.notDeepEqual(bytes(vm, 0x1d00, 32), welcome);
  assert.notDeepEqual(vm.renderFrame(), frame);
  key(11); // Up to Depart by Plane, first destination
  key(13);
  key(13);
  assert.notEqual(vm.peek(0x11), state);
  const route = bytes(vm, 0, 7), progress = bytes(vm, 0x10, 7);
  key(10); // Down to Crime Computer, Save Case, confirm
  key(13);
  key(10);
  key(13, input);
  key(13, input);
  vm.reset();
  for (let i = 0; i < 35; i++) vm.run(50000);
  launch(vm);
  signIn();
  key(13, pause);
  key(32, input);
  key(89, input);
  key(13);
  assert.deepEqual(bytes(vm, 0, 7), route, "same thief and route after reboot");
  assert.deepEqual(bytes(vm, 0x10, 7), progress, "same location and clock after reboot");
  vm.delete();
  console.log("PASS supplied game: intro, registration, briefing, investigation, flight, save, reboot and resume");
}
