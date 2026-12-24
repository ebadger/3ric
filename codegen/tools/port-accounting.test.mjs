// After web/build.ps1: node codegen/tools/port-accounting.test.mjs
// ACCT_DISKS optionally names the directory of four unzipped owner disks.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { buildFolder, buildGlue, buildProgram, writeFolder } from "./port-accounting.mjs";

async function boot(files, options) {
  const session = await harness.boot({ sd: buildSparseFat32({ ACCT: files }, options) });
  const vm = session.vm;
  for (const command of ["CD ACCT\r", "BRUN ACCT0800.PRG 0800\r"]) {
    for (const c of command) {
      vm.keyDown(c.charCodeAt(0));
      vm.run(80000);
    }
    if (command.startsWith("CD")) vm.run(1000000);
  }
  const text = () => session.textScreen().join("\n");
  function until(...stops) {
    for (const pc of stops) vm.addBreakpoint(pc);
    for (let i = 0; i < 120; i++) {
      vm.run(500000);
      if (vm.breakpointHit()) break;
    }
    vm.clearBreakpoints();
    if (!stops.includes(vm.pc())) assert.fail(`stalled at $${vm.pc().toString(16)}\n${text()}`);
  }
  function key(ch, ...stops) {
    vm.keyDown(ch.charCodeAt(0));
    vm.step();
    until(...stops);
  }
  until(0x0800);
  return { vm, text, until, key };
}

// Synthetic ACCY: only the short preimages at each hook, with a test
// caller using the original entry points, not the adapter's symbols.
const question = Uint8Array.from({ length: 0x711d }, (_, i) => (i ^ (i >> 8)) & 255);
const glue = buildGlue({ Q1: question });
const sym = glue.symbols;
const demo = assemble(`
        .org $0D80
        jmp demo
        .org $0DA1
        jsr $0EA0
        .org $0DFB
        txa
        pha
        .byte $A2
        .org $0EC6
        jsr $0F3B
        .org $0EEF
        lda #$20
        .byte $8D
        .org $1046
        jsr $0EA0
        rts
        .org $1336
        jsr $0EA0
        .org $151B
        jsr $0EA0
        .org $1A8F
        ldy $057B
        .org $1AAB
        rts
        .org $1B09
        jsr $0FE7
        .org $1BD7
        pha
        .byte $20,$E7
        .org $1E3B
        eor #$40
        .org $1E5D
        sty $1F
        pha
        .org $1EFD
        ldx #0
        .byte $8E
        .org $1100
demo:
        lda #'Q'
        sta $0312
        lda #'1'
        sta $0313
length:
        lda #2
        sta $030B
        jsr $0DFB
page:
        lda #$B1
        sta $0F96
        jsr $1046
        lda #$8C
        jsr $FDED
        ldx #21
row:    lda #$E1
        jsr $FDED
        lda #38
        sta $057B
        lda #$C2
        jsr $FDED
        lda #$C3
        jsr $FDED
        lda #$C4
        jsr $FDED
        lda #$8D
        jsr $FDED
        dex
        bne row
        lda #$D0
        jsr $FDED
        jsr $1A8F
        jmp $1B09
`);
const prg = buildProgram(demo.bytes, glue);
const fixture = { "ACCT0800.PRG": prg, Q1: question };
const changed = demo.bytes.slice();
changed[0x1e5d - demo.org] ^= 1;
assert.throws(() => buildProgram(changed, glue), /unexpected bytes at \$1e5d/);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "3ric-accounting-"));
try {
  assert.throws(() => buildFolder(temp), /missing ACC1/);
  fs.writeFileSync(path.join(temp, "other.dsk"), Buffer.alloc(143360));
  assert.throws(() => buildFolder(temp), /not a supported/);
  const dir = writeFolder(temp, fixture);
  assert.throws(() => writeFolder(temp, { Q1: Buffer.of(1) }), { code: "EEXIST" });
  assert.deepEqual(fs.readFileSync(path.join(dir, "Q1")), Buffer.from(question));
} finally {
  fs.rmSync(temp, { recursive: true });
}

{
  const { vm, text, until, key } = await boot(fixture, { fragment: ["Q1"] });
  until(sym.WAIT_KEY);
  assert.deepEqual(Uint8Array.from({ length: 29 }, (_, i) => vm.peek(0x2000 + i)), question.slice(-29));
  assert.match(text(), /^A\nBCD\n/);
  assert.match(text(), /\nP\n  V UP\/DN/);
  key("\n", sym.WAIT_KEY);
  assert.match(text(), /\nP\n \^V UP\/DN/);
  key("\t", sym.WAIT_KEY);
  assert.match(text(), /^A {37}BC\nA {37}BC\n/);
  key("\t", sym.WAIT_KEY);
  assert.match(text(), /^D\nD\n/);
  key("\t", sym.WAIT_KEY);
  key("\x0b", sym.WAIT_KEY);
  assert.match(text(), /\nP\n  V UP\/DN/);
  key("\r", 0xedbc);
  until(0xfd1b);
  assert.match(text(), /3RIC 6502 OS[\s\S]*>/);
  vm.delete();
}
for (const addr of [sym.PROXY + 18, sym.DOS_ENTRY, sym.MESSAGE]) {
  const mismatch = Buffer.from(prg);
  mismatch[addr - 0x0800] ^= 1;
  const { vm, until, text } = await boot({ "ACCT0800.PRG": mismatch });
  until(sym.HALT, 0xf146);
  assert.equal(vm.pc(), sym.HALT, "no DOS message call after ROM check fails");
  assert.match(text(), /INCOMPATIBLE ROM/);
  vm.delete();
}
for (const [addr, value, expected] of [
  [demo.symbols.LENGTH, 0, /INVALID FILE\s+PRESS A KEY/],
  [demo.symbols.LENGTH, 255, /INVALID FILE Q1\s+PRESS A KEY/],
  [demo.symbols.PAGE, 0xb2, /COURSE ERROR \$B2/],
]) {
  const invalid = Buffer.from(prg);
  invalid[addr + 1 - 0x0800] = value;
  const { vm, until, text } = await boot({ ...fixture, "ACCT0800.PRG": invalid });
  until(sym.ERROR_KEY);
  assert.match(text(), expected);
  vm.delete();
}
for (const files of [{ "ACCT0800.PRG": prg }, { ...fixture, Q1: question.slice(1) }]) {
  const { vm, until, text, key } = await boot(files);
  until(sym.ERROR_KEY);
  assert.match(text(), /MISSING OR INVALID FILE Q1/);
  key("\r", 0xedbc);
  vm.delete();
}
assert.throws(() => buildGlue({ Q1: new Uint8Array(0x7201) }), /invalid size/);
console.log("PASS accounting: fragmented SD read, Q window, wrapping, scrolling, table views, DOS return and file errors");

if (process.env.ACCT_DISKS) {
  const files = buildFolder(process.env.ACCT_DISKS);
  const course = { ...files };
  delete course["ACCT0800.PRG"];
  const { WAIT_KEY, QUIT } = buildGlue(course).symbols;
  const { vm, until, text, key } = await boot(files);
  const type = (keys) => { for (const c of keys) key(c, WAIT_KEY); };
  until(WAIT_KEY);
  assert.match(text(), /ESSENTIALS OF ACCOUNTING/);
  type("\r");
  assert.match(text(), /BEEP/);
  type("N");
  assert.match(text(), /TABLE OF CONTENTS/);
  type("M1\r1\r");
  assert.match(text(), /A______ING/);
  type("X\r");
  assert.match(text(), /TRY AGAIN/);
  type("CX\bcount\r");
  assert.match(text(), /CALLED ACCOUNTING\./);
  assert.doesNotMatch(text(), /TRY AGAIN/);
  type("\rY\r");
  assert.match(text(), /CORRECT/);
  type("B");
  assert.match(text(), /A______ING/);
  type("\x1bM3\r29\r\t");
  assert.match(text(), /ASSETS/);
  type("\t");
  assert.match(text(), /EQUITIES/);
  type("\t\x1bM10\r0\r");
  assert.match(text(), /ANALYSIS OF FINANCIAL\s+STATEMENTS/);
  type("MQUIT");
  key("\r", 0xfd1b);
  for (const ch of "DIR\r") key(ch, 0xfd1b);
  assert.match(text(), /<DIR> ACCT/);
  vm.delete();
  console.log("PASS real accounting disks: title, retries, editing, grading, Back, menu, supplemental table and Quit");

  // Sequential pass: Escape skips a response, Return advances a screen.
  // The real interpreter must cross every volume and finish after K819.
  const run = await boot(files, { sectorsPerCluster: 8, totalSectors: 600000 });
  const machine = run.vm;
  run.until(WAIT_KEY);
  run.key("\r", WAIT_KEY);
  run.key("N", WAIT_KEY);
  const parts = new Set();
  for (let n = 0; n < 1800 && machine.pc() !== QUIT; n++) {
    parts.add(machine.peek(0x0803));
    run.key(machine.peek(0x25) === 23 ? "\r" : "\x1b", WAIT_KEY, QUIT);
  }
  assert.deepEqual([...parts], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(machine.pc(), QUIT);
  assert.equal(String.fromCharCode(...[0, 1, 2, 3].map(i => machine.peek(0x0312 + i))), "K819");
  machine.delete();
  console.log("PASS real accounting disks: sequential navigation through all ten parts to the final review");
}
