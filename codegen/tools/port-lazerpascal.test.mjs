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
async function launch(files, fatOptions = {}, mutate) {
  const s = await harness.boot({ sd: buildSparseFat32({ PASCAL: files }, fatOptions) });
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
        lda #$A5
        sta $89
hang:   bra hang
`);
  const anix = new Uint8Array(0x1b00);
  anix.set(program.bytes);
  const g = P.buildGlue(rom, anix);
  const work = P.makeWorkDisk([]);
  const ref = P.makeWorkDisk([]);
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
  console.log(`PASS real ROM SD I/O: read/write, adjacent half, second drive, ZP preservation, refusals (${opts.sectorsPerCluster || 1} sectors/cluster)`);
}

async function refusal(label, mutateFiles, options, pattern, mutateVM) {
  const files = synthetic();
  mutateFiles(files);
  const s = await launch(files, options, mutateVM);
  assert.match(screen(s), pattern, label + ": " + screen(s));
  assert.notEqual(s.vm.peek(0x89), 0xa5, label + " must not start ANIX");
  console.log("PASS loader refusal: " + label);
}
await refusal("missing work disk", f => delete f["WORK.DSK"], {}, /MISSING OR NOT 140 KB/);
await refusal("missing reference disk", f => delete f["REF.DSK"], {}, /MISSING OR NOT 140 KB/);
await refusal("wrong file size", f => f["WORK.DSK"] = f["WORK.DSK"].slice(0, -1), {}, /MISSING OR NOT 140 KB/);
await refusal("fragmented work disk", () => {}, { fragment: ["WORK.DSK"] }, /INVALID\/FRAGMENTED/);
await refusal("fragmented reference disk", () => {}, { fragment: ["REF.DSK"] }, /INVALID\/FRAGMENTED/);
await refusal("mismatched ROM", () => {}, {}, /MATCHING 3RIC ROM/, vm => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1));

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
  console.log("PASS supplied disks: author/save/reload, functions/loop arithmetic, compiler errors, named P-code, drive isolation, real SD capture and cold restart");
} else {
  console.log("SKIP supplied software (set LAZER_DISKS=disk1.dsk.gz;disk2.dsk.gz)");
}
