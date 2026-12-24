// node codegen\tools\port-lazerpascal.test.mjs
// LAZER_DISKS="disk1.dsk.gz;disk2.dsk.gz" additionally exercises the real tools.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { readDos33Image } from "./ultima2/dos33.mjs";
import * as P from "./port-lazerpascal.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);
const diskOffset = (t, s) => (t * 16 + s) * 256;
const u32 = (vm, at) => Array.from({ length: 4 }, (_, i) => vm.peek(at + i)).reduce((n, b, i) => n + b * 2 ** (i * 8), 0);
const ascii = bytes => Buffer.from(bytes.map(b => b & 127)).toString("ascii").split("\0")[0];

{
  const data = Buffer.from([1, 2, 3, 4]);
  const disk = P.makeWorkDisk([
    { name: "PROG", type: 4, addr: 0x8000, data, locked: true },
    { name: "SOURCE.P", type: 0, data: Buffer.from("PROGRAM TEST;\r\0") },
  ]);
  const files = readDos33Image(disk).files;
  assert.equal(files[0].addr, 0x8000);
  assert.equal(files[0].locked, true);
  assert.deepEqual(files[0].data, new Uint8Array(data));
  assert.equal(ascii(files[1].data), "PROGRAM TEST;\r");
  assert.throws(() => P.makeWorkDisk([{ name: "A", data, type: 0 }, { name: "A", data, type: 0 }]), /duplicate/);
  assert.throws(() => P.readDisk(new Uint8Array(4)), /140 KB/);
  assert.throws(() => P.buildFolder(disk, disk, rom), /exact Lazer/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "3ric-lazer-"));
  const target = P.writeFolder(dir, { "SAVED.P": data });
  assert.throws(() => P.writeFolder(dir, { "SAVED.P": new Uint8Array(1) }), /EEXIST/);
  assert.deepEqual(fs.readFileSync(path.join(target, "SAVED.P")), data);
  fs.rmSync(path.join(target, "SAVED.P"));
  fs.rmdirSync(target);
  fs.rmdirSync(dir);
  console.log("PASS work-volume serialization, input rejection, existing-workspace protection");
}

function run(s, chunks = 100) {
  for (let i = 0; i < chunks; i++) s.vm.run(50000);
}
function type(s, line, settle = 100) {
  for (const c of line) {
    s.vm.keyDown(c === "\r" ? 13 : c.charCodeAt(0));
    run(s, 4);
  }
  run(s, settle);
}
function screen(s) { return s.textScreen().join("\n"); }
function command(s, line, chunks = 200) {
  s.vm.drainOutput();
  type(s, line + "\r", chunks);
  return screen(s);
}
async function launch(files, fatOptions = {}, mutate, mutateCard) {
  const card = buildSparseFat32({ PASCAL: files }, fatOptions);
  if (mutateCard) mutateCard(card);
  const s = await harness.boot({ sd: card });
  if (mutate) mutate(s.vm);
  command(s, "CD PASCAL", 60);
  command(s, "BRUN LAZR0800.PRG 0800", 2000);
  return s;
}

function synthetic() {
  const r = glue.shim.symbols;
  const program = assemble(`
        .org $9D00
        jmp entry
iob:    .byte 1,$60,1,0,3,5,0,0,0,$30,0,0,1,0,0,0
call:
        lda #>iob
        ldy #<iob
        jsr $${r.RWTS.toString(16)}
        rts
entry:
        ldx #15
set_zp:
        txa
        sta $B0,x
        dex
        bpl set_zp
        lda #$12
        sta $48
        lda #$34
        sta $49
        jsr call
        lda $3000
        sta $80
        ldx #15
check_zp:
        txa
        cmp $B0,x
        bne broken
        dex
        bpl check_zp
        lda $48
        cmp #$12
        bne broken
        lda $49
        cmp #$34
        bne broken
        bra preserved
broken:
        lda #$FF
        sta $89
failed: bra failed
preserved:
        inc $3000
        lda #2
        sta iob+12
        jsr call
        lda #1
        sta iob+12
        jsr call
        lda $3000
        sta $81
        lda #4
        sta iob+5
        jsr call
        lda $3000
        sta $82
        lda #2
        sta iob+2
        jsr call
        lda $3000
        sta $83
        lda #3
        sta iob+2
        jsr call
        lda iob+13
        sta $84
        lda #1
        sta iob+2
        lda #$50
        sta iob+1
        jsr call
        lda iob+13
        sta $85
        lda #$60
        sta iob+1
        lda #3
        sta iob+12
        jsr call
        lda iob+13
        sta $86
        lda #1
        sta iob+12
        lda #35
        sta iob+4
        jsr call
        lda iob+13
        sta $87
        lda #3
        sta iob+4
        lda #16
        sta iob+5
        jsr call
        lda iob+13
        sta $88
        lda #1
        sta iob+12
next_track:
        ldx test_index
        lda tracks,x
        sta iob+4
        lda #15
        sta iob+5
        jsr call
        ldx test_index
        lda $3000
        sta $3100,x
        inc $3000
        lda #2
        sta iob+12
        jsr call
        lda #1
        sta iob+12
        jsr call
        ldx test_index
        lda $3000
        sta $3110,x
        lda #14
        sta iob+5
        jsr call
        ldx test_index
        lda $3000
        sta $3120,x
        inc test_index
        lda test_index
        cmp #6
        bne next_track
        stz test_index
low_track:
        lda test_index
        sta iob+4
        lda #15
        sta iob+5
        jsr call
        ldx test_index
        lda $3000
        sta $3130,x
        inc test_index
        lda test_index
        cmp #3
        bne low_track
        lda #$A5
        sta $89
hang:   bra hang
test_index: .byte 0
tracks: .byte 0,16,31,32,33,34
`);
  const anix = new Uint8Array(0x1b00);
  anix.set(program.bytes);
  const g = P.buildGlue(rom, anix);
  const work = P.makeWorkDisk([]);
  const ref = P.makeWorkDisk([]);
  for (let t = 0; t < 35; t++) {
    work[diskOffset(t, 15)] = 0x40 + t;
    work[diskOffset(t, 14)] = 0x80 + t;
  }
  work[diskOffset(3, 5)] = 0x5a;
  work[diskOffset(3, 4)] = 0x11;
  ref[diskOffset(3, 4)] = 0x77;
  return { "LAZR0800.PRG": g.prg, "WORK.DSK": work, "REF.DSK": ref };
}
for (const opts of [{}, { sectorsPerCluster: 8, totalSectors: 600000, reservedBits: ["WORK.DSK", "REF.DSK"] }]) {
  const s = await launch(synthetic(), opts);
  assert.equal(s.vm.peek(0x89), 0xa5, screen(s));
  assert.deepEqual(Array.from({ length: 9 }, (_, i) => s.vm.peek(0x80 + i)),
    [0x5a, 0x5b, 0x11, 0x77, 0x40, 0x40, 0x40, 0x40, 0x40]);
  for (const [i, track] of [0, 16, 31, 32, 33, 34].entries()) {
    assert.equal(s.vm.peek(0x3100 + i), 0x40 + track, `track ${track} read`);
    assert.equal(s.vm.peek(0x3110 + i), 0x41 + track, `track ${track} write/read-back`);
    assert.equal(s.vm.peek(0x3120 + i), 0x80 + track, `track ${track} adjacent half`);
  }
  assert.deepEqual([0, 1, 2].map(t => s.vm.peek(0x3130 + t)), [0x41, 0x41, 0x42],
    "high-track writes must not alias tracks 0-2");
  console.log(`PASS real ROM SD I/O: full track range, read/write, adjacent half, second drive, ZP preservation, refusals (${opts.sectorsPerCluster || 1} sectors/cluster)`);
}

async function refusal(label, mutateFiles, options, pattern, mutateVM, mutateCard) {
  const files = synthetic();
  mutateFiles(files);
  let nesting, basic;
  const s = await launch(files, options, vm => {
    if (mutateVM) mutateVM(vm);
    nesting = vm.peek(0xcafe);
    basic = vm.romVisible(0xb234);
  }, mutateCard);
  assert.match(screen(s), pattern, label + ": " + screen(s));
  assert.notEqual(s.vm.peek(0x89), 0xa5, label + " must not start ANIX");
  assert.equal(s.vm.peek(0xcafe), nesting, label + " must preserve BASIC's NMI nesting state");
  assert.equal(s.vm.romVisible(0xb234), basic, label + " must preserve the BASIC ROM mapping");
  console.log("PASS loader refusal: " + label);
}
await refusal("missing work disk", f => delete f["WORK.DSK"], {}, /MISSING OR NOT 140 KB/);
await refusal("missing reference disk", f => delete f["REF.DSK"], {}, /MISSING OR NOT 140 KB/);
await refusal("wrong file size", f => f["WORK.DSK"] = f["WORK.DSK"].slice(0, -1), {}, /MISSING OR NOT 140 KB/);
await refusal("fragmented work disk", () => {}, { fragment: ["WORK.DSK"] }, /INVALID\/FRAGMENTED/);
await refusal("fragmented reference disk", () => {}, { fragment: ["REF.DSK"] }, /INVALID\/FRAGMENTED/);
await refusal("mismatched ROM", () => {}, {}, /MATCHING 3RIC ROM/, vm => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));
await refusal("missing work disk with BASIC on", f => delete f["WORK.DSK"], {}, /MISSING OR NOT 140 KB/, vm => {
  vm.poke(0xcafe, 1);
  vm.readBus(0xc006);
});

function cardDirectory(card) {
  const view = new DataView(card.buffer, card.byteOffset, card.byteLength);
  const sectors = new Map(Array.from({ length: view.getUint32(12, true) }, (_, i) => {
    const at = 16 + i * 516;
    return [view.getUint32(at, true), card.subarray(at + 4, at + 516)];
  }));
  const mbr = sectors.get(0);
  const partition = new DataView(mbr.buffer, mbr.byteOffset, 512).getUint32(0x1c6, true);
  const boot = sectors.get(partition);
  const dv = new DataView(boot.buffer, boot.byteOffset, 512);
  const data = dv.getUint32(28, true) + dv.getUint16(14, true) + boot[16] * dv.getUint32(36, true);
  const root = sectors.get(data + (dv.getUint32(44, true) - 2) * boot[13]);
  const entries = Array.from({ length: 16 }, (_, i) => root.subarray(i * 32, i * 32 + 32));
  const e = entries.find(e => Buffer.from(e.subarray(0, 11)).toString("ascii") === "PASCAL     ");
  assert.ok(e, "fixture PASCAL entry");
  const cluster = e[26] + e[27] * 256 + e[20] * 65536 + e[21] * 16777216;
  return sectors.get(data + (cluster - 2) * boot[13]);
}
await refusal("full directory ends at EOC", f => delete f["REF.DSK"], {}, /MISSING OR NOT 140 KB/, undefined, card => {
  const dir = cardDirectory(card);
  for (let i = 0; i < 512; i += 32) if (!dir[i]) dir[i] = 0xe5;
});
for (const low of [0xf0, 0xf7, 0xf8, 0xff]) {
  await refusal(`reserved/bad/end starting cluster $0fffff${low.toString(16)}`, () => {}, {}, /INVALID\/FRAGMENTED/, undefined, card => {
    const dir = cardDirectory(card);
    for (let i = 0; i < 512; i += 32) {
      if (Buffer.from(dir.subarray(i, i + 11)).toString("ascii") !== "WORK    DSK") continue;
      dir.set([0xff, 0x0f], i + 20);
      dir.set([low, 0xff], i + 26);
      return;
    }
    assert.fail("fixture WORK.DSK entry");
  });
}

{
  const install = glue.loader.symbols.INSTALL;
  const resume = install + 3;
  const s = await launch(synthetic(), {}, vm => {
    vm.poke(0xcafe, 1);
    vm.readBus(0xc006);
    vm.addBreakpoint(install);
  });
  assert.equal(s.vm.pc(), install, "stop before the installation bank transition");
  assert.equal(s.vm.peek(0xcafe), 1, "validation leaves BASIC's nesting flag unchanged");
  assert.equal(s.vm.romVisible(0xb234), true, "validation leaves BASIC visible");
  s.vm.step();
  assert.equal(s.vm.pc(), resume);
  assert.equal(s.vm.peek(0xcafe), 0, "nesting flag is cleared before the soft switch");
  s.vm.addBreakpoint(resume);
  const nmi = rom[0xfffa] | rom[0xfffb] << 8;
  s.vm.addBreakpoint(nmi);
  s.vm.readBus(0xc070); // real VIA1 CB2 NMI, through the unchanged ROM handler
  run(s, 10);
  assert.equal(s.vm.pc(), nmi, "the interrupt must actually enter the ROM NMI vector");
  s.vm.removeBreakpoint(nmi);
  run(s, 100);
  assert.equal(s.vm.pc(), resume, "NMI returns between the flag store and soft switch");
  assert.equal(s.vm.peek(0xcafe), 0);
  assert.equal(s.vm.romVisible(0xb234), false, "NMI leaves BASIC disabled with the cleared nesting flag");
  s.vm.clearBreakpoints();
  run(s, 200);
  assert.equal(s.vm.peek(0x89), 0xa5, "ANIX and sector I/O still start after the interrupted bank transition");
  console.log("PASS NMI-safe installation transition and unchanged BASIC state on refusal");
}

// Read the actual written card through the guest's real SPI/ROM path. No host
// file mutation or VM-private SD accessor substitutes for persistence.
function captureDisk(s, base) {
  const vm = s.vm;
  const stub = assemble(`
        .org $0300
        lda #0
        sta $B8
        lda #$50
        sta $B9
        jsr $E1B9
        lda #$A5
        sta $02FF
hang:   bra hang
  `);
  vm.loadData(stub.org, stub.bytes);
  const disk = new Uint8Array(P.DSK_BYTES);
  for (let n = 0; n < 280; n++) {
    for (let i = 0; i < 4; i++) vm.poke(0xb0 + i, Math.floor((base + n) / 2 ** (i * 8)) & 255);
    vm.poke(0x2ff, 0);
    vm.setPC(stub.org);
    for (let wait = 0; wait < 20 && vm.peek(0x2ff) !== 0xa5; wait++) vm.run(50000);
    assert.equal(vm.peek(0x2ff), 0xa5, "guest SD capture timed out");
    for (let i = 0; i < 512; i++) disk[n * 512 + i] = vm.peek(0x5000 + i);
  }
  return disk;
}

if (process.env.LAZER_DISKS) {
  const paths = process.env.LAZER_DISKS.split(";");
  assert.equal(paths.length, 2, "LAZER_DISKS must contain two paths separated by ;");
  const inputs = paths.map(p => fs.readFileSync(p));
  const built = P.buildFolder(...inputs, rom);
  assert.deepEqual(P.buildFolder(inputs[1], inputs[0], rom).files, built.files, "disk order is detected");
  const s = await launch(built.files);
  assert.match(screen(s), /ANIX V1\.1/);
  assert.match(command(s, "PC HELLO.P"), /COMPILATION SUCCESSFUL, NO ERRORS/);
  assert.match(command(s, "PRUN P.OUT"), /SUM = 21/);
  assert.match(command(s, "ED"), /ED --/);
  const program = [
    "PROGRAM MATH;", "VAR I,S:INTEGER;", "FUNCTION SQUARE(N);",
    "BEGIN SQUARE:=N*N; END;", "BEGIN", "S:=0;",
    "FOR I:=1 TO 5 DO S:=S+SQUARE(I);",
    "WRITELN('ANSWER=',S#);", "END.",
  ];
  type(s, "I\r" + program.join("\r") + "\r\r");
  assert.match(command(s, "S MATH.P"), /:S MATH\.P/);
  type(s, "Q\rY\r");
  assert.match(command(s, "ED MATH.P"), /ED --/);
  assert.match(command(s, "L"), /SQUARE:=N\*N/);
  type(s, "Q\rY\r");
  assert.match(command(s, "PC MATH.P"), /COMPILATION SUCCESSFUL, NO ERRORS/);
  assert.match(command(s, "PRUN P.OUT"), /ANSWER=55/);
  command(s, "RENAME P.OUT MATH");
  assert.match(command(s, "PRUN MATH"), /ANSWER=55/);
  assert.match(command(s, "DIR D2:"), /MAIL\.P/);
  command(s, "ED");
  type(s, "I\rPROGRAM BAD;\rBEGIN\rTHIS IS NOT PASCAL\rEND.\r\r");
  command(s, "S BAD.P");
  type(s, "Q\rY\r");
  const badOutput = command(s, "PC BAD.P");
  assert.match(badOutput, /ERROR AT LINE|AT LINE|ERROR.*3/i);
  assert.doesNotMatch(badOutput, /COMPILATION SUCCESSFUL/);
  assert.match(command(s, "PRUN MATH"), /ANSWER=55/, "named executable survives a later compiler failure");
  const base = u32(s.vm, built.shim.symbols.BASES);
  const refBase = u32(s.vm, built.shim.symbols.BASES + 4);
  assert.match(command(s, "EXIT"), /3RIC 6502 OS/);
  assert.equal(s.vm.peek(0xcafe), 1, "EXIT restores BASIC's NMI nesting state");
  assert.equal(s.vm.peekMapped(0xb234), rom[0xb234], "EXIT restores the BASIC ROM overlay");
  assert.match(command(s, "DIR"), /PASCAL/, "DOS commands work after EXIT");
  assert.equal(s.vm.peekMapped(0xb234), rom[0xb234], "keyboard NMIs keep the restored BASIC bank visible");
  assert.match(command(s, "CD PASCAL"), /OK/);
  const savedByte = s.vm.peek(0x800);
  command(s, "BSAVE CHECK.PRG 0800 0001");
  s.vm.poke(0x5000, savedByte ^ 255);
  command(s, "BLOAD CHECK.PRG 5000");
  assert.equal(s.vm.peek(0x5000), savedByte, "DOS's BASIC-bank BSAVE entry saves a real file after EXIT");
  assert.match(command(s, "BRUN LAZR0800.PRG 0800", 2000), /ANIX V1\.1/, "workspace can be relaunched");
  assert.match(command(s, "PRUN MATH"), /ANSWER=55/, "saved program runs after relaunch");
  const work = captureDisk(s, base);
  const ref = captureDisk(s, refBase);
  assert.deepEqual(ref, built.files["REF.DSK"], "writes never touch the reference drive");
  const catalog = readDos33Image(work).files;
  assert.match(ascii(catalog.find(f => f.name === "MATH.P").data), /SQUARE\(N\)/);
  assert.equal(catalog.find(f => f.name === "MATH").type, 0x20, "real compiled P-code file persisted");
  const fresh = await launch({ ...built.files, "WORK.DSK": work, "REF.DSK": ref });
  assert.match(command(fresh, "PRUN MATH"), /ANSWER=55/, "cold boot runs persisted P-code without compiling");
  assert.match(command(fresh, "PC MATH.P"), /COMPILATION SUCCESSFUL, NO ERRORS/, "cold boot recompiles saved editor source");
  assert.match(command(fresh, "PRUN P.OUT"), /ANSWER=55/);
  const fullWork = built.files["WORK.DSK"].slice();
  fullWork.fill(0, diskOffset(17, 0) + 0x38, diskOffset(17, 0) + 0x38 + 35 * 4);
  const full = await launch({ ...built.files, "WORK.DSK": fullWork });
  assert.match(command(full, "PC HELLO.P"), /DISK FULL/, "real compiler allocation failure unwinds through the adapter");
  assert.match(command(full, "DIR"), /HELLO\.P/, "ANIX remains usable after disk-full error");
  console.log("PASS supplied disks: author/save/reload, functions/loop arithmetic, compiler/disk-full errors, named P-code, EXIT/relaunch, drive isolation, real SD capture and cold restart");
} else {
  console.log("SKIP supplied software (set LAZER_DISKS=disk1.dsk.gz;disk2.dsk.gz)");
}
