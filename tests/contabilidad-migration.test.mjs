import assert from "node:assert/strict";
import test from "node:test";
import { createCompany, applyCommand } from "../Contabilidad/engine.js";
import { parseCatalog, planCatalog } from "../Contabilidad/migration.js";

test("imports posted accounts and non-posting groups, identifies duplicate codes and tolerates re-import", () => {
  const fields = [
    ["COD_CTA", 6],
    ["NAME_CTA", 16],
    ["TIPO_CTA", 1],
    ["NIVEL_CTA", 1],
  ];
  const records = [
    ["70", "Patrimonio", "C", "S"],
    ["7001", "Aportes", "C", "D"],
    ["7001", "Otro nombre", "C", "D"],
  ];
  const header = 33 + fields.length * 32,
    width = 1 + fields.reduce((n, [, size]) => n + size, 0);
  const bytes = Buffer.alloc(header + records.length * width, 0);
  bytes[0] = 3;
  bytes.writeUInt32LE(records.length, 4);
  bytes.writeUInt16LE(header, 8);
  bytes.writeUInt16LE(width, 10);
  fields.forEach(([name, size], i) => {
    const pos = 32 + i * 32;
    bytes.write(name, pos);
    bytes[pos + 11] = 67;
    bytes[pos + 16] = size;
  });
  bytes[header - 1] = 13;
  records.forEach((row, i) =>
    bytes.write(
      " " + row.map((v, j) => v.padEnd(fields[j][1])).join(""),
      header + i * width,
    ),
  );
  const source = parseCatalog(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "cuentas.dbf",
  );
  const base = createCompany(),
    plan = planCatalog(source, base);
  assert.equal(plan.headings, 1);
  assert.deepEqual(plan.skipped[0].slice(0, 2), ["7001", "Otro nombre"]);
  const changed = applyCommand(base, plan.commands[0]);
  assert.equal(changed.accountGroups[0].code, "70");
  assert.equal(
    changed.accounts.some((a) => a.code === "70"),
    false,
  );
  assert.equal(changed.accounts.find((a) => a.code === "7001").type, "equity");
  assert.equal(planCatalog(source, changed).commands.length, 0);
  assert.equal(changed.journals.length, 0);
});

test("validates catalog batches atomically and preserves quoted delimited fields", () => {
  const bytes = new TextEncoder().encode(
    'COD_EMPRE;NAME_EMPRE;TIPO_EMPRE\r\nAC1;"Gómez; Hijos";X\n',
  );
  const source = parseCatalog(bytes.buffer, "empresas.csv"),
    base = createCompany();
  assert.throws(() => planCatalog(source, base, {}));
  const plan = planCatalog(source, base, { X: "supplier" });
  assert.equal(plan.fresh[0].name, "Gómez; Hijos");
  const cmd = plan.commands[0];
  assert.throws(() =>
    applyCommand(base, {
      ...cmd,
      data: { ...cmd.data, rows: [...cmd.data.rows, ...cmd.data.rows] },
    }),
  );
  assert.equal(base.contacts.length, 0);
});
