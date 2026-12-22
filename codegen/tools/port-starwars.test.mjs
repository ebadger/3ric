// Run after web/build.ps1:
//   node codegen/tools/port-starwars.test.mjs
//
// The synthetic card covers the loader, language-card ROM copy, RWTS
// replacement and direct pads. STARWARS_DSK adds the exact owner image.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { buildFat32Image, buildSparseFat32, readFat32 } from "./ultima5/fat32.mjs";
import * as P from "./port-starwars.mjs";
import gamepads from "../../web/gamepad.js";

const rom = P.readRom();
const glue = P.buildGlue(rom);
const symbols = glue.symbols;
const { SNES } = gamepads;

assert.equal(glue.rwts.org, 0xcc40);
assert.ok(glue.rwts.org >= 0xcc40 && glue.rwts.symbols.RWTS_END <= 0xcd6c,
  "RWTS clears live KEYSTATE/FAT variables, $CAFE, DOS state and the SD buffer");
assert.equal(glue.pads.org, 0xde00);
assert.ok(glue.pads.symbols.PADS_END < 0xe000, "pad resident stays in the unused LC pages");
assert.ok(glue.pads.bytes.length <= 0x100, "pad resident fits its one-page copier");
assert.equal(
  P.validatePadResident({
    org: P.PADS_ORG,
    bytes: new Uint8Array(0x100),
    symbols: { PADS_END: P.PADS_ORG + 0x100 },
  }),
  0x100,
  "a full one-page pad resident is valid",
);
assert.throws(
  () => P.validatePadResident({
    org: P.PADS_ORG,
    bytes: new Uint8Array(0x101),
    symbols: { PADS_END: P.PADS_ORG + 0x101 },
  }),
  /one \$DE00-\$DEFF page/,
  "a pad resident that crosses the one-page copy bound is rejected",
);
assert.ok(glue.loader.symbols.LOADER_END <= 0x2000, "loader stays below scratch at $2000");
assert.deepEqual(
  Array.from(glue.loader.bytes.slice(
    glue.loader.symbols.COPY_LC_DST - glue.loader.org - 11,
    glue.loader.symbols.COPY_LC_DST - glue.loader.org,
  )),
  [0x2c, 0x89, 0xc0, 0x2c, 0x89, 0xc0, 0xa0, 0x00, 0xb9, 0x00, 0x20],
  "LC image copy uses write-only C089 and leaves ROM readable",
);
const baseHigh = glue.loader.symbols.BASE + 3;
const dataHigh = glue.loader.symbols.DATASTART + 3;
const clusterEnd = glue.loader.symbols.CLUSTER_DONE - glue.loader.org;
const topByteAdd = [0xad, baseHigh & 0xff, baseHigh >> 8,
  0x6d, dataHigh & 0xff, dataHigh >> 8,
  0x8d, baseHigh & 0xff, baseHigh >> 8];
const clusterBytes = glue.loader.bytes.slice(clusterEnd, clusterEnd + 48);
assert.ok(
  clusterBytes.some((_, i) => topByteAdd.every((value, j) => clusterBytes[i + j] === value)),
  "cluster LBA addition keeps datastart's top byte",
);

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
        bit $C082
        bit $C082

        lda #$10
        sta $B0
        lda #$11
        sta $B1
        lda #$12
        sta $B2
        lda #$13
        sta $B3
        lda #$14
        sta $B4
        lda #$15
        sta $B5
        lda #$16
        sta $B6
        lda #$17
        sta $B7
        lda #$18
        sta $B8
        lda #$19
        sta $B9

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
        jsr call_rwts
        lda $3000
        sta $0280

        lda #1
        sta $B7ED
        lda #<$3100
        sta $B7F0
        lda #>$3100
        sta $B7F1
        lda #1
        sta $B7F4
        jsr call_rwts
        lda $3100
        sta $0281

        lda #0
        sta $B7ED
        lda #<$3000
        sta $B7F0
        lda #>$3000
        sta $B7F1
        inc $3000
        lda #2
        sta $B7F4
        jsr call_rwts

        lda #1
        sta $B7ED
        lda #<$3100
        sta $B7F0
        lda #>$3100
        sta $B7F1
        lda #1
        sta $B7F4
        jsr call_rwts
        lda $3100
        sta $0283

        lda #0
        sta $B7ED
        lda #<$3000
        sta $B7F0
        lda #>$3000
        sta $B7F1
        lda #1
        sta $B7F4
        jsr call_rwts
        lda $3000
        sta $0282

        lda #0
        sta $B7F4
        jsr call_rwts
        php
        sta $0284
        pla
        and #1
        sta $0286
        lda $B7F5
        sta $0285

        lda #3
        sta $B7F4
        jsr call_rwts
        php
        sta $0287
        pla
        and #1
        sta $0289
        lda $B7F5
        sta $0288

        lda #1
        sta $B7F4
        lda #35
        sta $B7EC
        jsr call_rwts
        php
        sta $028A
        pla
        and #1
        sta $028C
        lda $B7F5
        sta $028B

        lda #4
        sta $B7EC
        lda #16
        sta $B7ED
        jsr call_rwts
        php
        sta $028D
        pla
        and #1
        sta $028F
        lda $B7F5
        sta $028E

rom_rwts_done:
        nop
        bit $C08B
        bit $C08B

        lda #34
        sta $B7EC
        lda #15
        sta $B7ED
        lda #<$DD00
        sta $B7F0
        lda #>$DD00
        sta $B7F1
        lda #1
        sta $B7F4
        jsr call_rwts
        lda $DD00
        sta $0290

        inc $DD00
        lda #2
        sta $B7F4
        jsr call_rwts
        lda #1
        sta $B7F4
        jsr call_rwts
        lda $DD00
        sta $0291

        lda #14
        sta $B7ED
        jsr call_rwts
        lda $DD00
        sta $0292

        lda #2
        sta $B7EC
        lda #15
        sta $B7ED
        jsr call_rwts
        lda $DD00
        sta $0293

        lda #0
        sta $B7F4
        jsr call_rwts
        php
        sta $0299
        pla
        and #1
        sta $029B
        lda $B7F5
        sta $029A

        lda #3
        sta $B7F4
        jsr call_rwts
        php
        sta $029C
        pla
        and #1
        sta $029E
        lda $B7F5
        sta $029D

        lda #1
        sta $B7F4
        lda #35
        sta $B7EC
        jsr call_rwts
        php
        sta $029F
        pla
        and #1
        sta $02A1
        lda $B7F5
        sta $02A0

        lda #2
        sta $B7EC
        lda #16
        sta $B7ED
        jsr call_rwts
        php
        sta $02A2
        pla
        and #1
        sta $02A4
        lda $B7F5
        sta $02A3

lc_rwts_done:
        nop

        ldx #0
        jsr $${symbols.PAD_AXIS.toString(16)}
        sty $0294
        ldx #1
        jsr $${symbols.PAD_AXIS.toString(16)}
        sty $0295
        jsr $${symbols.BUTTON0.toString(16)}
        sta $0296
        jsr $${symbols.BUTTON1.toString(16)}
        sta $0297
        jsr $${symbols.BUTTONS.toString(16)}
        sta $0298
        lda #$AA
        sta $82
hang:
        bra hang

call_rwts:
        ldy #$E8
        lda #$B7
        jsr $B7B5
        rts
`;
  const program = assemble(source);
  assert.equal(program.bytes[0], 0x20, "synthetic entry begins with JSR");
  assert.equal(program.bytes[1], 0x24);
  assert.equal(program.bytes[2], 0x9c);
  return program;
}

const synthetic = syntheticProgram();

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
  disk.set(synthetic.bytes, 0x9c00 - 0x8a00 + sector(0, 7));
  disk[sector(4, 0)] = 0x5a;
  disk[sector(4, 1)] = 0x11;
  disk[sector(34, 14)] = 0x44;
  disk[sector(34, 15)] = 0x77;
  disk[sector(2, 15)] = 0x22;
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

function runToBreakpoint(vm, address, label, budget = 80_000_000) {
  assert.ok(vm.addBreakpoint(address), `${label}: breakpoint accepted`);
  let cycles = 0;
  while (cycles < budget) {
    cycles += vm.runCycles(50_000);
    if (vm.breakpointHit()) break;
  }
  vm.removeBreakpoint(address);
  assert.equal(vm.breakpointHit(), true, `${label}: reached $${address.toString(16)}`);
  assert.equal(vm.pc(), address, `${label}: stopped at its breakpoint`);
}

const firstLcPageDone = glue.loader.symbols.COPY_LC_NEXT;
const padProbe = assemble(`
        .org $0300
probe:
        bit $C08B
        bit $C08B
        ldx #0
        jsr $${symbols.PAD_AXIS.toString(16)}
        sty $0280
        ldx #1
        jsr $${symbols.PAD_AXIS.toString(16)}
        sty $0281
        jsr $${symbols.BUTTON0.toString(16)}
        sta $0282
        jsr $${symbols.BUTTON1.toString(16)}
        sta $0283
        jsr $${symbols.BUTTONS.toString(16)}
        sta $0284
        bit $C082
        bit $C082
done:
        nop
        bra done
`);

function probePads(vm, controller0, controller1) {
  assert.equal(vm.setGamepadState(0, controller0), true, "controller 0 state accepted");
  assert.equal(vm.setGamepadState(1, controller1), true, "controller 1 state accepted");
  vm.loadData(padProbe.org, padProbe.bytes);
  vm.setPC(padProbe.symbols.PROBE);
  runToBreakpoint(vm, padProbe.symbols.DONE, "pad probe");
  return Array.from({ length: 5 }, (_, i) => vm.peek(0x0280 + i));
}

{
  const disk = syntheticDisk();
  const memory = P.loadBoot(disk);
  assert.equal(memory[0xb600], 0x01);
  assert.equal(memory[0xb744], 0x20);
  assert.equal(memory[0xb7b8], symbols.RWTS_ENTRY & 0xff);
  assert.equal(memory[0xb7b9], symbols.RWTS_ENTRY >> 8);
  assert.equal(memory[0x9c00], 0x20);
  const startPatch = P.diskPatches(symbols).find((p) => p.track === 28 && p.sector === 5);
  assert.deepEqual(
    startPatch.after.slice(0, 6),
    [0x2c, 0x8b, 0xc0, 0x20, symbols.BUTTON1 & 0xff, symbols.BUTTON1 >> 8],
  );
  assert.deepEqual(
    Array.from(glue.pads.bytes.slice(
      glue.pads.symbols.SCAN_PADS - glue.pads.org + 2,
      glue.pads.symbols.SCAN_PADS - glue.pads.org + 5,
    )),
    [0x2c, 0x8b, 0xc0],
    "the LC pad scan completes the second C08B access before storing state",
  );
  assert.equal(disk[sector(4, 0)], 0x5a);
  assert.equal(disk[sector(4, 1)], 0x11);
  const rawCard = buildFat32Image({ [P.FOLDER]: syntheticFiles() });
  const cardDisk = readFat32(rawCard).tree[P.FOLDER][P.DSK_NAME];
  assert.equal(cardDisk[sector(4, 0)], 0x5a);
  assert.equal(cardDisk[sector(4, 1)], 0x11);
  console.log(`PASS layout: RWTS $${symbols.RWTS_ENTRY.toString(16)}, pads $${symbols.PAD_AXIS.toString(16)}`);
}

for (const [label, options] of [
  ["512-byte clusters", {}],
  ["4 KB clusters", { sectorsPerCluster: 8, totalSectors: 600000 }],
]) {
  const { session, vm } = await boot(syntheticFiles(), options, (vm) => {
    vm.setGamepadState(0, SNES.B | SNES.START | SNES.LEFT);
    vm.addBreakpoint(firstLcPageDone);
  });
  assert.equal(vm.breakpointHit(), true, `${label}: stopped after the first upper-ROM page`);
  vm.readBus(0xc08b);
  vm.readBus(0xc08b);
  assert.deepEqual(
    [vm.peekMapped(0xd000), vm.peekMapped(0xd0ff)],
    [rom[0xd000], rom[0xd0ff]],
    `${label}: first upper-ROM page copied byte-for-byte`,
  );
  vm.readBus(0xc082);
  vm.readBus(0xc082);
  vm.removeBreakpoint(firstLcPageDone);
  runToBreakpoint(vm, glue.loader.symbols.COPY_RWTS, `${label} upper-ROM copy`);
  assert.deepEqual(
    [vm.regX(), vm.peek(glue.loader.symbols.COPY_ROM_SRC + 2), vm.peek(glue.loader.symbols.COPY_LC_DST + 2)],
    [0, 0, 0],
    `${label}: upper-ROM copy finished after all 48 pages`,
  );
  vm.readBus(0xc08b);
  vm.readBus(0xc08b);
  for (let address = 0xd000; address <= 0xffff; address++) {
    assert.equal(
      vm.peekMapped(address),
      rom[address],
      `${label}: post-INIT LC ROM copy differs at $${address.toString(16)}`,
    );
  }
  vm.readBus(0xc082);
  vm.readBus(0xc082);
  runToBreakpoint(vm, synthetic.symbols.ROM_RWTS_DONE, `${label} ROM-mode RWTS`);
  assert.equal(vm.breakpointHit(), true, `${label}: stopped after ROM-mode RWTS calls`);
  assert.equal(vm.pc(), synthetic.symbols.ROM_RWTS_DONE);
  assert.equal(vm.romVisible(0xf1bb), true, `${label}: raw SD calls restore upper ROM visibility`);
  assert.deepEqual(
    Array.from({ length: 3 }, (_, i) => vm.peek(0x0280 + i)),
    [0x5a, 0x11, 0x5b],
    `${label}: valid ROM-mode read, odd-half read and RMW`,
  );
  assert.equal(vm.peek(0x0283), 0x11, `${label}: ROM-mode RMW preserved the odd half`);
  assert.deepEqual(
    [
      ...Array.from({ length: 3 }, (_, i) => vm.peek(0x0284 + i)),
      ...Array.from({ length: 3 }, (_, i) => vm.peek(0x0287 + i)),
      ...Array.from({ length: 3 }, (_, i) => vm.peek(0x028a + i)),
      ...Array.from({ length: 3 }, (_, i) => vm.peek(0x028d + i)),
    ],
    [0, 0, 0, 0x40, 0x40, 1, 0x40, 0x40, 1, 0x40, 0x40, 1],
    `${label}: seek succeeds and invalid command/track/sector set status and carry`,
  );

  runToBreakpoint(vm, synthetic.symbols.LC_RWTS_DONE, `${label} LC-mode RWTS`);
  assert.equal(vm.romVisible(0xf1bb), false, `${label}: language-card RAM remained visible`);
  assert.deepEqual(
    [0xd000, 0xe000, 0xf000, 0xf1bb, ...Array.from({ length: 6 }, (_, i) => 0xfffa + i)]
      .map((address) => vm.peekMapped(address)),
    [0xd000, 0xe000, 0xf000, 0xf1bb, ...Array.from({ length: 6 }, (_, i) => 0xfffa + i)]
      .map((address) => rom[address]),
    `${label}: copied upper ROM samples and vectors into language-card RAM`,
  );
  assert.deepEqual(
    Array.from({ length: 12 }, (_, i) => vm.peek(0x0299 + i)),
    [0, 0, 0, 0x40, 0x40, 1, 0x40, 0x40, 1, 0x40, 0x40, 1],
    `${label}: LC seek succeeds and invalid command/track/sector set status and carry`,
  );
  for (let i = 0; i < 1500 && vm.peek(0x82) !== 0xaa; i++) vm.run(50000);
  assert.equal(
    vm.peek(0x82),
    0xaa,
    `${label}: synthetic program completed (pc $${vm.pc().toString(16)}, serial ${JSON.stringify(
      vm.drainOutput() + "\n" + session.textScreen().join("\n")
    )})`,
  );
  assert.equal(vm.peek(0x0294), 0x00, `${label}: left controls paddle 0`);
  assert.equal(vm.peek(0x0295), 0x80, `${label}: vertical neutral controls paddle 1`);
  assert.equal(vm.peek(0x0296), 0x80, `${label}: B fires`);
  assert.equal(vm.peek(0x0297), 0x80, `${label}: Start is button 1`);
  assert.equal(vm.peek(0x0298), 0x80, `${label}: combined buttons include either button group`);
  assert.equal(vm.peek(0x0290), 0x77, `${label}: LC RWTS reads track 34`);
  assert.equal(vm.peek(0x0291), 0x78, `${label}: LC RWTS writes track 34`);
  assert.equal(vm.peek(0x0292), 0x44, `${label}: LC RMW preserves track 34's other half`);
  assert.equal(vm.peek(0x0293), 0x22, `${label}: track 34 does not alias track 2`);
  assert.deepEqual(
    Array.from({ length: 10 }, (_, i) => vm.peek(0xb0 + i)),
    Array.from({ length: 10 }, (_, i) => 0x10 + i),
    `${label}: RWTS preserves $B0-$B9 across all calls`,
  );
  assert.equal(vm.peek(symbols.RWTS_ENTRY), glue.rwts.bytes[0], `${label}: RWTS resident`);
  assert.equal(vm.peekMapped(symbols.PAD_AXIS), glue.pads.bytes[0], `${label}: LC pad resident`);
  if (label === "512-byte clusters") {
    const cases = [
      ["released", 0, 0, [0x80, 0x80, 0, 0, 0]],
      ["left/up/B", SNES.LEFT | SNES.UP | SNES.B, 0, [0x00, 0x00, 0x80, 0, 0x80]],
      ["right/down/X", SNES.RIGHT | SNES.DOWN | SNES.X, 0, [0xff, 0xff, 0x80, 0, 0x80]],
      ["opposite/A", SNES.LEFT | SNES.RIGHT | SNES.UP | SNES.DOWN | SNES.A, 0, [0x80, 0x80, 0, 0x80, 0x80]],
      ["Y", SNES.Y, 0, [0x80, 0x80, 0, 0x80, 0x80]],
      ["Start", SNES.START, 0, [0x80, 0x80, 0, 0x80, 0x80]],
      ["controller 2 B", 0, SNES.LEFT | SNES.UP | SNES.B, [0x00, 0x00, 0x80, 0, 0x80]],
      ["controller 2 X/A", 0, SNES.RIGHT | SNES.DOWN | SNES.X | SNES.A, [0xff, 0xff, 0x80, 0x80, 0x80]],
      ["released after input", 0, 0, [0x80, 0x80, 0, 0, 0]],
    ];
    for (const [name, controller0, controller1, expected] of cases) {
      assert.deepEqual(probePads(vm, controller0, controller1), expected, `${label}: ${name}`);
    }
    assert.equal(vm.romVisible(0xf1bb), true, `${label}: pad probe restored ROM visibility`);
  }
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
  const { session, vm } = await boot(syntheticFiles(), {}, (vm) => {
    vm.addBreakpoint(glue.loader.symbols.COMPARE_FIRST);
  });
  assert.equal(vm.breakpointHit(), true, "bad-place injection reached the raw sector comparison");
  assert.equal(vm.pc(), glue.loader.symbols.COMPARE_FIRST);
  vm.poke(0xc800, vm.peek(0xc800) ^ 1);
  vm.removeBreakpoint(glue.loader.symbols.COMPARE_FIRST);
  for (let i = 0; i < 400; i++) vm.run(50000);
  const output = vm.drainOutput() + "\n" + session.textScreen().join("\n");
  assert.match(output, /CANNOT LOCATE ON THE CARD/, JSON.stringify(output.slice(-300)));
  assert.notEqual(vm.peek(0x82), 0xaa, "bad-place refusal must stop before game entry");
  console.log("PASS loader refuses: misplaced disk");
}

{
  const bad = new Uint8Array(P.DSK_BYTES);
  assert.throws(() => P.buildFolder(bad, rom), /not the supported Star Wars disk/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "3ric-starwars-output-"));
  try {
    const input = path.join(root, "input.dsk");
    fs.writeFileSync(input, new Uint8Array([1, 2, 3]));
    const outRoot = path.join(root, "fresh", "nested");
    const directory = P.writeFolder(input, outRoot, {
      [P.PRG_NAME]: new Uint8Array([0x01]),
      [P.DSK_NAME]: new Uint8Array([0x02]),
    });
    assert.equal(directory, path.join(outRoot, P.FOLDER));
    assert.deepEqual(fs.readFileSync(path.join(directory, P.PRG_NAME)), Buffer.from([0x01]));
    assert.deepEqual(fs.readFileSync(path.join(directory, P.DSK_NAME)), Buffer.from([0x02]));
    assert.throws(
      () => P.writeFolder(input, outRoot, {}),
      /refusing to overwrite existing output folder/,
    );
    assert.throws(
      () => P.validateOutputPaths(path.join(directory, P.DSK_NAME), outRoot),
      /overwrite the input/,
    );
    const directParent = path.join(root, "existing-parent");
    fs.mkdirSync(directParent);
    const mkdirSync = fs.mkdirSync;
    let rejectedExistingParent = false;
    fs.mkdirSync = (target, options) => {
      if (path.resolve(target) === path.resolve(directParent) && options?.recursive) {
        rejectedExistingParent = true;
        const error = new Error("operation not permitted");
        error.code = "EPERM";
        throw error;
      }
      return mkdirSync(target, options);
    };
    try {
      assert.equal(
        P.writeFolder(input, directParent, { [P.PRG_NAME]: new Uint8Array([0x03]) }),
        path.join(directParent, P.FOLDER),
      );
      assert.equal(rejectedExistingParent, false, "an existing output parent is not mkdir'd");
    } finally {
      fs.mkdirSync = mkdirSync;
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log("PASS converter refuses unsafe input/output paths and creates nested parents");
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
  vm.setGamepadState(0, SNES.B | SNES.START | SNES.LEFT);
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
