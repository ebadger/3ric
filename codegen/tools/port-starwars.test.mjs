// Run after web/build.ps1:
//   node codegen/tools/port-starwars.test.mjs
//
// The synthetic card covers the loader, language-card ROM copy, RWTS
// replacement and direct pads. STARWARS_DSK adds the exact owner image.
import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-starwars.mjs";

const rom = P.readRom();
const glue = P.buildGlue(rom);
const symbols = glue.symbols;

assert.equal(glue.rwts.org, 0xcb20);
assert.ok(glue.rwts.org > 0xcafe && glue.rwts.symbols.RWTS_END < 0xcd00,
  "RWTS clears $CAFE and the C800-C9FF SD buffer");
assert.equal(glue.pads.org, 0xde00);
assert.ok(glue.pads.symbols.PADS_END < 0xe000, "pad resident stays in the unused LC pages");
assert.ok(glue.loader.symbols.LOADER_END <= 0x2000, "loader stays below scratch at $2000");

function sector(track, number) {
  return P.sectorOffset(track, number);
}

function syntheticProgram() {
  const source = `
        .org $9C00
        jsr test_entry

        .org $9C24
test_entry:
        cld

        lda #4
        sta $B7EC
        lda #0
        sta $B7ED
        lda #<$3000
        sta $B7F0
        lda #>$3000
        sta $B7F1
        lda #1
        sta $B7F4
        ldy #$E8
        lda #$B7
        jsr $B7B5
        lda $3000
        sta $80

        lda #1
        sta $B7ED
        lda #<$3100
        sta $B7F0
        lda #>$3100
        sta $B7F1
        lda #1
        sta $B7F4
        ldy #$E8
        lda #$B7
        jsr $B7B5
        lda $3100
        sta $81

        lda #0
        sta $B7ED
        lda #<$3000
        sta $B7F0
        lda #>$3000
        sta $B7F1
        inc $3000
        lda #2
        sta $B7F4
        ldy #$E8
        lda #$B7
        jsr $B7B5

        lda #1
        sta $B7ED
        lda #<$3100
        sta $B7F0
        lda #>$3100
        sta $B7F1
        lda #1
        sta $B7F4
        ldy #$E8
        lda #$B7
        jsr $B7B5
        lda $3100
        sta $84

        lda #0
        sta $B7ED
        lda #<$3000
        sta $B7F0
        lda #>$3000
        sta $B7F1
        lda #1
        sta $B7F4
        ldy #$E8
        lda #$B7
        jsr $B7B5
        lda $3000
        sta $83

        bit $C08B
        bit $C08B
        ldx #0
        jsr $${symbols.PAD_AXIS.toString(16)}
        sty $85
        jsr $${symbols.BUTTON0.toString(16)}
        sta $86
        jsr $${symbols.BUTTON1.toString(16)}
        sta $87
        lda #$AA
        sta $82
hang:
        bra hang
`;
  const program = assemble(source);
  assert.equal(program.bytes[0], 0x20, "synthetic entry begins with JSR");
  assert.equal(program.bytes[1], 0x24);
  assert.equal(program.bytes[2], 0x9c);
  return program.bytes;
}

function syntheticDisk() {
  const disk = new Uint8Array(P.DSK_BYTES);
  disk.set([0x01, 0xa5, 0x27, 0xc9], 0);
  disk.set([0x20, 0x89, 0xfe, 0x4c, 0x00, 0x9c], sector(0, 1) + 0x44);
  disk.set(
    [0x08, 0x78, 0x20, 0x00, 0xbd, 0xb0, 0x03, 0x28, 0x18, 0x60, 0x28, 0x38, 0x60],
    sector(0, 1) + 0xb5,
  );
  for (const p of P.diskPatches(symbols)) {
    disk.set(p.before, sector(p.track, p.sector) + p.offset);
  }
  disk.set(syntheticProgram(), 0x9c00 - 0x8a00 + sector(0, 7));
  disk[sector(4, 0)] = 0x5a;
  disk[sector(4, 1)] = 0x11;
  return P.patchDisk(disk, symbols);
}

function syntheticFiles() {
  return {
    [P.PRG_NAME]: glue.prg,
    [P.DSK_NAME]: syntheticDisk(),
  };
}

async function boot(files, fatOptions = {}, beforeRun) {
  const session = await harness.boot({
    sd: buildSparseFat32({ [P.FOLDER]: files }, fatOptions),
  });
  const vm = session.vm;
  if (beforeRun) beforeRun(vm);
  for (const line of [`CD ${P.FOLDER}\r`, `BRUN ${P.PRG_NAME} 0800\r`]) {
    for (const ch of line) {
      vm.keyDown(ch === "\r" ? 13 : ch.charCodeAt(0));
      for (let i = 0; i < 8; i++) vm.run(20000);
    }
    for (let i = 0; i < 100; i++) vm.run(50000);
  }
  return { session, vm };
}

{
  const disk = syntheticDisk();
  const memory = P.loadBoot(disk);
  assert.equal(memory[0xb600], 0x01);
  assert.equal(memory[0xb744], 0x20);
  assert.equal(memory[0xb7b8], symbols.RWTS_ENTRY & 0xff);
  assert.equal(memory[0xb7b9], symbols.RWTS_ENTRY >> 8);
  assert.equal(memory[0x9c00], 0x20);
  console.log(`PASS layout: RWTS $${symbols.RWTS_ENTRY.toString(16)}, pads $${symbols.PAD_AXIS.toString(16)}`);
}

for (const [label, options] of [
  ["512-byte clusters", {}],
  ["4 KB clusters", { sectorsPerCluster: 8, totalSectors: 600000 }],
]) {
  const { session, vm } = await boot(syntheticFiles(), options, (vm) => {
    vm.setGamepadState(0, (1 << 0) | (1 << 3) | (1 << 6));
  });
  for (let i = 0; i < 1500 && vm.peek(0x82) !== 0xaa && vm.peek(0x82) !== 0xee; i++) {
    vm.run(50000);
  }
  assert.equal(
    vm.peek(0x82),
    0xaa,
    `${label}: synthetic program completed (pc $${vm.pc().toString(16)}, serial ${JSON.stringify(
      vm.drainOutput() + "\n" + session.textScreen().join("\n")
    )})`,
  );
  assert.equal(vm.peek(0x80), 0x5a, `${label}: RWTS read T4/S0`);
  assert.equal(vm.peek(0x81), 0x11, `${label}: RWTS reads the original odd half`);
  assert.equal(vm.peek(0x83), 0x5b, `${label}: RWTS write/read-back`);
  if (vm.peek(0x84) !== 0x11) {
    console.log("RWTS debug", {
      b3000: vm.peek(0x3000).toString(16),
      b3100: vm.peek(0x3100).toString(16),
      saved: vm.peek(0x84).toString(16),
      iob: Array.from({ length: 16 }, (_, i) => vm.peek(0xb7e8 + i).toString(16).padStart(2, "0")).join(" "),
    });
  }
  assert.equal(vm.peek(0x84), 0x11, `${label}: write preserved the other half-sector`);
  assert.equal(vm.peek(0x85), 0x00, `${label}: left paddle`);
  assert.equal(vm.peek(0x86), 0x80, `${label}: B fires`);
  assert.equal(vm.peek(0x87), 0x80, `${label}: Start is button 1`);
  assert.equal(vm.peek(symbols.RWTS_ENTRY), glue.rwts.bytes[0], `${label}: RWTS resident`);
  assert.equal(vm.peekMapped(symbols.PAD_AXIS), glue.pads.bytes[0], `${label}: LC pad resident`);
  console.log(`PASS loader, ROM copy, RWTS and pads on ${label}`);
}

async function expectFailure(label, mutate, fatOptions, pattern, beforeRun) {
  const files = syntheticFiles();
  mutate(files);
  const { session, vm } = await boot(files, fatOptions, beforeRun);
  for (let i = 0; i < 400; i++) vm.run(50000);
  const output = vm.drainOutput() + "\n" + session.textScreen().join("\n");
  assert.match(output, pattern, `${label}: ${JSON.stringify(output.slice(-300))}`);
  assert.notEqual(vm.peek(0x82), 0xaa, `${label}: game entry must not run`);
  console.log(`PASS loader refuses: ${label}`);
}

await expectFailure(
  "missing disk",
  (files) => delete files[P.DSK_NAME],
  {},
  /STARWARS\.DSK IS MISSING/,
);
await expectFailure(
  "fragmented disk",
  () => {},
  { fragment: [P.DSK_NAME] },
  /STARWARS\.DSK IS FRAGMENTED/,
);
await expectFailure(
  "unknown ROM SD routines",
  () => {},
  {},
  /NEEDS THE 3RIC ROM/,
  (vm) => vm.poke(0xe20a, vm.peek(0xe20a) ^ 1),
);
await expectFailure(
  "wrong disk",
  (files) => { files[P.DSK_NAME][0] ^= 0xff; },
  {},
  /STARWARS\.DSK IS NOT THIS STAR WARS/,
);

{
  const bad = new Uint8Array(P.DSK_BYTES);
  assert.throws(() => P.buildFolder(bad, rom), /not the supported Star Wars disk/);
  console.log("PASS converter refuses another disk hash");
}

if (process.env.STARWARS_DSK) {
  const built = P.buildFolder(fs.readFileSync(process.env.STARWARS_DSK), rom);
  const { session, vm } = await boot(built.files);
  let title = false;
  for (let i = 0; i < 1500; i++) {
    vm.run(50000);
    if (vm.pc() >= 0x9c0f && vm.pc() < 0x9c20 && !vm.textMode()) {
      title = true;
      break;
    }
  }
  assert.equal(title, true, "the hires title is running");

  vm.keyDown(0x20);
  let welcome = "";
  for (let i = 0; i < 4000; i++) {
    vm.run(50000);
    welcome = session.textScreen().join("\n");
    if (welcome.includes("WELCOME TO STAR WARS")) break;
  }
  assert.match(welcome, /WELCOME TO STAR WARS/);
  assert.doesNotMatch(welcome, /A=.*X=.*Y=/);

  vm.addBreakpoint(0xfa86);
  vm.setGamepadState(0, (1 << 0) | (1 << 3) | (1 << 6));
  let entered = false;
  for (let i = 0; i < 5000 && !vm.breakpointHit(); i++) {
    vm.run(50000);
    if (!vm.textMode()) entered = true;
  }
  assert.equal(vm.breakpointHit(), false, "gameplay must not enter the monitor BREAK handler");
  assert.equal(entered, true, "Start enters hires gameplay");
  assert.equal(vm.peekMapped(symbols.PAD_AXIS), glue.pads.bytes[0], "pad resident survives mission setup");
  assert.equal(vm.peekMapped(symbols.BTN0), 0x80, "B fires");
  assert.equal(vm.peekMapped(symbols.BTN1), 0x80, "Start is button 1");
  assert.equal(vm.peekMapped(symbols.PADDLE0), 0x00, "left controls paddle 0");
  const frame = vm.renderFrame();
  let lit = 0;
  for (let i = 0; i < frame.length; i += 4) {
    if (frame[i] || frame[i + 1] || frame[i + 2]) lit++;
  }
  assert.ok(lit > 3000, `gameplay frame has pixels (${lit})`);
  console.log(`PASS original disk: title, welcome and pad-started hires gameplay (${lit} lit pixels)`);
} else {
  console.log("skip original-disk play check (set STARWARS_DSK)");
}
