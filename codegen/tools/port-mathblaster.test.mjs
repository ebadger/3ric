// After web/build.ps1: node codegen/tools/port-mathblaster.test.mjs
// MATHBLASTER_DISK adds the owner-supplied Disk Copy image.
import assert from "node:assert/strict";
import fs from "node:fs";
import harness from "./harness.cjs";
import { buildSparseFat32 } from "./ultima5/fat32.mjs";
import { buildGame, buildProgram, picture, PRG, worksheet } from "./port-mathblaster.mjs";

assert.throws(() => buildProgram(Buffer.alloc(838484)), /SHA-256/);
assert.throws(() => picture([2]), /bad picture run/);
assert.throws(() => picture([0x80]), /short picture/);

const ascii = "0123456789=.%+-/x_: ";
function field(record, mask) {
  return [...record.subarray(2)].filter(t => t !== 255 && (t & mask)).map(t => ascii[t & 31]).join("");
}

function sums(count, operand = i => i) {
  const sheet = Buffer.alloc(721);
  sheet[0] = count;
  for (let i = 0; i < count; i++) {
    const n = operand(i);
    sheet.set([1, 19, 13, 19, 128 + n, 19, 10, 19, 129 + n, 255], 1 + 16 * i);
    sheet[641 + i] = 1;
    sheet[681 + i] = 2;
  }
  return sheet;
}

// Synthetic decks, artwork and Pascal strings exercise the same linker,
// BRUN and game code without distributing any game data.
function fixture() {
  const sheet = sums(4);
  assert.deepEqual([...worksheet(sheet, "ADD.1")[0].subarray(0, 8)], [1, 2, 1, 13, 128, 10, 65, 255]);
  const files = new Map();
  for (const subject of ["ADD", "SUB", "MUL", "DIV", "FRA", "REV"])
    for (let i = 1; i <= 6; i++) files.set(`DATA/${subject}.${i}`, sheet);
  files.set("DATA/ADD.2", sums(9));
  files.set("DATA/ADD.6", sums(40, i => 4 + i % 3));
  const fractions = sums(4);
  fractions.set([129, 15, 4, 10, 139, 130, 133, 255], 1);          // 1/4 = .25
  fractions.set([129, 15, 2, 10, 133, 128, 140, 255], 17);         // 1/2 = 50%
  fractions.set([131, 15, 2, 10, 129, 147, 129, 143, 130, 255], 33); // 3/2 = 1 1/2
  files.set("DATA/FRA.1", fractions);
  const labels = Buffer.alloc(3200);
  labels.set(Buffer.from("\x04Sums"), 0x82b);
  labels.set(Buffer.from("\x09Fractions"), 0x858);
  files.set("TK.DATA", labels);
  files.set("MBPTEXT", Buffer.from("\x01Q".repeat(50)));
  for (const name of ["ENTRY.PIC", "PICTURE0", "MBP.CERT1"])
    files.set(name, Buffer.from(Array(128).fill([120, 0x55]).flat()));
  files.set("SPRITES1", Buffer.alloc(448, 0x7f));
  files.get("SPRITES1").writeUInt16LE(48, 6);
  files.set("SPRITES2", Buffer.alloc(4500));
  files.set("GOODIES", Buffer.alloc(400));
  return buildGame(files);
}

{
  const review = sums(22, i => i % 4);
  review.set([3, 18, 128, 10, 128, 255], 1 + 18 * 16);
  review.set([1, 1, 14, 136, 10, 131, 255], 1 + 20 * 16);
  review.set([1, 2, 14, 135, 10, 133, 255], 1 + 21 * 16);
  assert.deepEqual(worksheet(review, "REV.1").slice(20).map(row => [...row.subarray(0, 2)]), [[3, 5], [3, 5]]);
  const division = worksheet(review, "REV.3")[18];
  assert.equal(field(division, 128), "0");
  checkMath(division);
}

async function boot({ prg, symbols: s }) {
  const session = await harness.boot({ sd: buildSparseFat32({ [PRG]: prg }) });
  const { vm } = session;
  const hud = () => session.textScreen().slice(20).join("\n");
  const mem = (p, n) => Buffer.from(Array.from({ length: n }, (_, i) => vm.peek(p + i)));
  const word = p => vm.peek(p) + 256 * vm.peek(p + 1);
  function wait(limit) {
    for (let i = 0; i < limit && vm.pc() !== s.KEY; i++) vm.run(100000);
    assert.equal(vm.pc(), s.KEY, `keyboard timeout: ${hud()}`);
  }
  for (const c of `BRUN ${PRG} 0800\r`) {
    vm.keyDown(c.charCodeAt(0));
    vm.run(120000);
  }
  vm.addBreakpoint(s.KEY);
  wait(500);
  assert.ok(vm.sdReadCount() >= Math.ceil(prg.length / 512));
  assert.equal(vm.textMode(), 0);
  assert.equal(vm.mixed(), 1);
  assert.match(hud(), /STAGE 1.*\n1 COUNTDOWN/);
  const key = c => {
    vm.keyDown(typeof c === "number" ? c : c.charCodeAt(0));
    vm.step();
    wait(25);
  };
  const type = answer => {
    for (const c of answer) key(c);
    key(13);
  };
  const record = () => mem(word(s.CARD), 14);
  const rockets = () => {
    const lanes = Array.from({ length: 4 }, (_, i) => mem(0x650 + 10 * i, 10).map(c => c & 127).toString().trim());
    assert.equal(new Set(lanes).size, 4);
    const target = lanes.indexOf(field(record(), 64));
    assert.notEqual(target, -1);
    return { lanes, target };
  };
  return { vm, session, hud, word, key, type, record, rockets, s };
}

{
  const { vm, session, hud, key, type, record, rockets, s } = await boot(fixture());
  key("2");
  const first = record();
  type("99");
  assert.match(hud(), /ANSWER:  \?/);
  type("99");
  assert.match(hud(), /SCORE: 00.*\nSPACE: CONTINUE/);
  for (let i = 1; i < 4; i++) {
    key(" ");
    key("9");
    key(8);
    type(String(record()[6] - 64));
  }
  key(" ");
  assert.match(hud(), /REVIEW THE ONES YOU MISSED\nSCORE: 03\/04/);
  key("R");
  assert.deepEqual(record(), first);
  assert.equal(vm.peek(s.TOTAL), 1);
  type(String(first[6] - 64));
  key(" ");
  assert.match(hud(), /100%.*\nSCORE: 01\/01/);
  key(13);
  assert.equal(vm.peek(s.CENTER), 20, "replay restores equation alignment");
  key(27);
  key("1");
  key(8);
  assert.equal(field(record(), 64), "4");
  key(" ");
  assert.equal(field(record(), 64), "1");
  key(27);
  key("3");
  type(field(record(), 128));
  assert.match(hud(), /SCORE: 01/);
  key(27);
  key("4");
  for (let i = 0; i < 4; i++) {
    assert.equal(vm.peek(s.GROUP_ROW), i % 3);
    type(field(record(), vm.peek(s.DECK + i) % 2 ? 128 : 64));
    assert.equal(vm.peek(s.SCORE), i + 1);
    key(" ");
  }
  key(27);
  key("M");
  key("A");
  key("A");
  assert.match(hud(), /FRACTIONS[\s\S]*SOUND OFF/);
  key("2");
  for (let i = 0; i < 4; i++) {
    const answer = field(record(), 64);
    type(answer === ".25" ? "0.25" : answer.replace(/%$/, ""));
    assert.equal(vm.peek(s.SCORE), i + 1);
    key(" ");
  }
  key(27);
  key("D");
  key("D");
  key("W");
  assert.match(hud(), /STAGE 6/);
  const sentinel = vm.peek(s.MISSED);
  key("5");
  assert.equal(vm.peek(s.MISSED), sentinel, "41st pool entry must not overwrite missed cards");
  assert.deepEqual(rockets().lanes.sort(), ["1", "5", "6", "7"]);
  key(27);
  key("S");
  key("S");
  key("5");
  let recurring;
  for (let i = 0; i < 9; i++) {
    const { target, lanes } = rockets();
    recurring = recurring ? recurring.filter(n => lanes.includes(n)) : lanes;
    if (i === 0) {
      if (target === 0) key("D");
      key(" ");
      assert.equal(vm.peek(s.RETRY), 1);
      key(" ");
      assert.match(hud(), /SCORE: 00.*\nSPACE: CONTINUE/);
    } else {
      for (let j = 0; j < target; j++) key("D");
      key(" ");
      assert.equal(vm.peek(s.SCORE), i);
    }
    key(" ");
  }
  assert.ok(recurring.length < 3, "three predictable answers appeared on every launch");
  assert.match(hud(), /SCORE: 08\/09/);
  key(27);
  vm.clearBreakpoints();
  vm.keyDown(27);
  for (let i = 0; i < 30; i++) vm.run(100000);
  assert.equal(vm.textMode(), 1);
  assert.match(session.textScreen().join("\n"), /3RIC 6502 OS[\s\S]*>/);
  vm.delete();
  console.log("PASS native BRUN, five activities, scoring, review, rocket choices, fractions and visible DOS exit");
}

// Check the equations independently of the answer bits (including the
// transposed zero on the review sheet). '/' is a fraction bar, ':' division.
function value(text) {
  const sum = text.replace(/%$/, "").split(" ").reduce((sum, part) => {
    const [n, d = 1] = part.split("/");
    return sum + Number(n) / Number(d);
  }, 0);
  return text.endsWith("%") ? sum / 100 : sum;
}

function checkMath(row) {
  const tokens = [...row.subarray(2, row.indexOf(255, 2))];
  const equation = tokens.map(t => ascii[t & 31]).join("");
  const [left, result] = equation.split("=");
  const [a, op, b] = left.split(/([+x:-])/);
  const x = value(a), y = b === undefined ? 0 : value(b);
  const expected = op ? { "+": x + y, "-": x - y, x: x * y, ":": x / y }[op] : x;
  assert.ok(Math.abs(expected - value(result)) < 1e-10, equation);
  assert.equal(field(row, 64), result);
}

if (process.env.MATHBLASTER_DISK) {
  const disk = fs.readFileSync(process.env.MATHBLASTER_DISK);
  const { vm, hud, word, key, type, record, rockets, s } = await boot(buildProgram(disk));
  assert.match(hud(), /ADDITION/);
  const menu = vm.renderFrame().slice();
  key("1");
  assert.ok(vm.renderFrame().some((b, i) => b !== menu[i]));
  assert.equal(field(record(), 64), "2");
  key(8);
  assert.match(hud(), /COUNTDOWN\s+25\/25/);
  key(27);
  key("M");
  assert.match(hud(), /SOUND OFF/);
  let problems = 0;
  for (const subject of ["ADDITION", "SUBTRACTION", "MULTIPLICATION", "DIVISION", "FRACTIONS", "REVIEW"]) {
    for (let stage = 1; stage <= 6; stage++) {
      assert.ok(hud().includes(subject) && hud().includes(`STAGE ${stage}`), hud());
      for (const activity of ["2", "3"]) {
        key(activity);
        const total = vm.peek(s.TOTAL);
        const seen = new Set();
        for (let i = 0; i < total; i++) {
          const row = record();
          assert.equal(vm.peek(s.CURRENT), i);
          seen.add(word(s.CARD));
          if (activity === "2") checkMath(row);
          const answer = field(row, activity === "2" ? 64 : 128);
          assert.ok(answer && hud().includes("ANSWER:"), hud());
          type(answer.startsWith(".") ? `0${answer}` : answer.replace(/%$/, ""));
          assert.equal(vm.peek(s.SCORE), i + 1, `${subject} ${stage}: ${answer} ${hud()}`);
          if (answer.includes(" ")) {
            const tokens = row.subarray(2, row.indexOf(255, 2));
            const col = 20 - tokens.length + 2 * tokens.indexOf(64 + 19);
            const last = 42 + 17;
            const line = vm.peek(s.ROW_LO + last) + 256 * vm.peek(s.ROW_HI + last);
            assert.equal(word(line + col), 0, "revealed mixed number still has an underline");
          }
          key(" ");
        }
        assert.equal(seen.size, total);
        assert.match(hud(), /100%/);
        if (activity === "2") problems += total;
        key(27);
      }
      key("5");
      const { target } = rockets();
      for (let i = 0; i < target; i++) key(21);
      key(" ");
      assert.match(hud(), /SCORE: 01/);
      key(27);
      key(10);
    }
    key(21);
  }
  assert.equal(problems, 905);
  key("4");
  for (let i = 0; i < 4; i++) {
    const row = record();
    type(field(row, hud().includes("MISSING") ? 128 : 64));
    assert.equal(vm.peek(s.SCORE), i + 1);
    key(" ");
  }
  vm.delete();
  console.log(`PASS original disk: ${problems} problems in both directions, all 36 rocket sets and an Orbit page`);
}
