// Run after web/build.ps1. Set MCS_DSK for the original editor integration.
import assert from "node:assert/strict";
import fs from "node:fs";
import { assemble } from "./asm6502.mjs";
import harness from "./harness.cjs";
import { convert, program, resident, songDisk } from "./port-mcs.mjs";
import { readDos33Image } from "./ultima2/dos33.mjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";

function run(vm, chunks) {
  const peaks = [0, 0];
  for (let n = 0; n < chunks; n++) {
    vm.run(50000);
    const samples = vm.drainAudio();
    for (let i = 0; i < samples.length; i++)
      peaks[i & 1] = Math.max(peaks[i & 1], Math.abs(samples[i]));
  }
  return peaks;
}

function type(vm, text) {
  for (const ch of text) {
    vm.keyDown(ch.charCodeAt(0));
    run(vm, 3);
  }
}

function launch(vm) {
  type(vm, "CD MCS\r");
  run(vm, 20);
  type(vm, "BRUN MCS0800.PRG 0800\r");
  run(vm, 350);
}

async function boot(files, options) {
  const s = await harness.boot({ sd: buildSparseFat32({ MCS: files }, options) });
  launch(s.vm);
  return s;
}

await assert.rejects(convert(Buffer.alloc(143360)), /Dr. Encinitas/);
const pair = [
  { name: "TRIAL", addr: 0x4000, data: Buffer.alloc(768, 0x12) },
  { name: "TRIAL.OBJ", addr: 0x7400, data: Buffer.alloc(512, 0x34) },
];
const volume = songDisk(pair);
assert.equal(readDos33Image(volume).files.length, pair.length);
for (const [i, f] of readDos33Image(volume).files.entries()) {
  assert.equal(f.name, pair[i].name);
  assert.deepEqual(Buffer.from(f.data), pair[i].data);
}

// Exercise the last two halves of the last SD sector, past the 8-bit index.
const mem = new Uint8Array(0xb800);
mem.set(assemble(`
        .org $0827
        lda #34
        sta $B48A
        lda #15
        sta $B48B
        stz $B48E
        lda #$30
        sta $B48F
        lda #$56
        sta $3000
        lda #2
        jsr transfer
        bcs done
        dec $B48B
        lda #1
        jsr transfer
        bcs done
        lda $3000
        sta $3100
        inc $B48B
        lda #1
        jsr transfer
        bcs done
        lda $3000
        sta $3101
        lda #4
        jsr transfer
        bcc done
        lda $B493
        sta $3102
done:   bra done
transfer:
        sta $B492
        lda #$B4
        ldy #$86
        jmp $BD00
`).bytes, 0x827);
const fixture = { "MCS0800.PRG": program(mem, resident()) };
volume[volume.length - 512] = 0xab;
for (const options of [{}, { sectorsPerCluster: 64, totalSectors: 4300000,
  fragment: ["SONGS.DSK"], reservedBits: ["SONGS.DSK"] }]) {
  const { vm } = await boot({ ...fixture, "SONGS.DSK": volume }, options);
  assert.deepEqual([0x3100, 0x3101, 0x3102].map(a => vm.peek(a)), [0xab, 0x56, 0x40]);
  vm.delete();
}
for (const bad of [{}, { "SONGS.DSK": volume.subarray(0, 512) }, { "SONGS.DSK": Buffer.alloc(volume.length) }]) {
  const s = await boot({ ...fixture, ...bad });
  assert.match(s.textScreen().join("\n"), /CHECK WRITABLE SONGS.DSK/);
  s.vm.delete();
}
for (const fault of ["ROM", "read-only", 0x0ffffff7, 0x01000000, 0x0fffffff]) {
  const sd = Buffer.from(buildSparseFat32({ MCS: { ...fixture, "SONGS.DSK": volume } }));
  // Match the directory entry, not the loader's embedded filename.
  const entry = sd.indexOf("SONGS   DSK\x20");
  assert.ok(entry > 0);
  if (fault === "read-only") sd[entry + 11] |= 1;
  if (typeof fault === "number") {
    const cluster = sd.readUInt16LE(entry + 26);
    assert.ok(cluster < 128);
    let sector = 16;
    while (sd.readUInt32LE(sector) !== 2048 + 32) sector += 516;
    sd.writeUInt32LE(fault, sector + 4 + cluster * 4);
  }
  const s = await harness.boot({ sd });
  if (fault === "ROM") {
    s.vm.addBreakpoint(0x0800);
    launch(s.vm);
    assert.equal(s.vm.pc(), 0x0800);
    s.vm.clearBreakpoints();
    s.vm.poke(0xed14, s.vm.peek(0xed14) ^ 1);
    run(s.vm, 5);
  } else launch(s.vm);
  assert.match(s.textScreen().join("\n"), fault === "ROM" ? /WRONG 3RIC ROM/ : /CHECK WRITABLE SONGS.DSK/);
  s.vm.delete();
}
{
  const s = await harness.boot();
  s.load(fixture["MCS0800.PRG"], 0x0800);
  s.vm.poke(0xcc32, 0);
  s.vm.setPC(0x0800);
  run(s.vm, 10);
  assert.match(s.textScreen().join("\n"), /CHECK WRITABLE SONGS.DSK/);
  s.vm.delete();
}
console.log("PASS paired files, fragmented RWTS, sibling sector, format and volume refusals");

if (process.env.MCS_DSK) {
  const disk = fs.readFileSync(process.env.MCS_DSK);
  const files = await convert(disk);
  const songs = readDos33Image(files["SONGS.DSK"]).files;
  assert.equal(songs.length, 28);
  const original = readDos33Image(disk).files;
  for (const f of songs) assert.deepEqual(f.data, original.find(g => g.name === f.name).data);
  const s = await boot(files, { sectorsPerCluster: 8, totalSectors: 600000, fragment: ["SONGS.DSK"] });
  const vm = s.vm;
  assert.equal(vm.textMode(), 0);
  assert.equal(vm.peek(0x36) | vm.peek(0x37) << 8, 0xfdf0);
  assert.equal(vm.peek(0x38) | vm.peek(0x39) << 8, 0xfd1b);
  assert.ok(vm.enableAudio(48000));
  const screen = () => s.textScreen().join("\n");
  function command(line) {
    type(vm, line + "\r");
    run(vm, 180);
    assert.match(screen(), /RET: EDIT/);
    assert.doesNotMatch(screen(), /DISK ERROR/);
  }
  function play() {
    type(vm, "\r");
    run(vm, 40);
    assert.equal(vm.textMode(), 0);
    assert.doesNotMatch(screen(), /RET: EDIT/);
    vm.keyDown(74);
    const peaks = run(vm, 45);
    assert.ok(peaks.every(v => v > 0.01), `stereo audio: ${peaks}`);
    type(vm, "X");
    run(vm, 45);
    assert.ok(run(vm, 5).every(v => v < 0.001), "stopped");
  }
  type(vm, "v");
  command("cat");
  for (const f of songs.filter(f => f.addr === 0x4000)) assert.ok(screen().includes(f.name), f.name);
  command("load canon");
  play();
  type(vm, "V");
  command("LOAD NEW");
  type(vm, "\r");
  run(vm, 40);
  const parts = () => [0x4100, 0x7400].map((a, i) => {
    const end = vm.peek(0x4076 + i) | vm.peek(0x4078 + i) << 8;
    return Buffer.from(Array.from({ length: end + 4 - a }, (_, j) => vm.peek(a + j)));
  });
  const blank = parts();
  type(vm, "G");
  run(vm, 10);
  type(vm, "Z");
  assert.deepEqual([vm.peek(0xa0b), vm.peek(0xa0c)], [0x60, 0x26]);
  type(vm, "A3");
  run(vm, 40);
  type(vm, "Z".repeat(12) + "3");
  run(vm, 40);
  const edited = parts();
  for (let i = 0; i < 2; i++) assert.equal(edited[i].length, blank[i].length + 4);
  type(vm, "V");
  command("SAVE DUET");
  vm.reset();
  run(vm, 45);
  launch(vm);
  assert.deepEqual(parts(), blank);
  type(vm, "V");
  command("CAT");
  assert.match(screen(), /DUET/);
  command("LOAD DUET");
  assert.deepEqual(parts(), edited);
  play();
  vm.delete();
  console.log("PASS original editor: 14 scores, Canon, two-staff edit, SD save, reset, reload and stereo replay");
} else console.log("SKIP original editor (set MCS_DSK)");
