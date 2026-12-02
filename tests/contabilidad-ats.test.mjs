import { test } from "node:test";
import assert from "node:assert/strict";
import { createCompany, applyCommand } from "../Contabilidad/engine.js";
import { prepareAts, zipAts } from "../Contabilidad/ats.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

function fixture() {
  const date = "2026-11-11",
    taxId = "1790016919001",
    name = "Empresa Nacional";
  let c = createCompany({ taxId, name });
  const apply = (type, id, data) => {
    c = applyCommand(c, { type, id, data });
  };
  apply("contact", "v", { name: "Proveedor", taxId: "1790015507001", kind: "both" });
  apply("item", "i", { name: "Artículo", sku: "a", kind: "stock", taxRate: 15, price: 10 });
  apply("item", "z", { name: "Servicio", sku: "b", kind: "service", taxRate: 0, price: 20 });
  apply("purchase", "p", {
    date,
    contactId: "v",
    number: "003-001-000000198",
    lines: [{ itemId: "i", qty: 5, price: 200 }],
  });
  apply("withholding", "w", {
    date,
    documentId: "p",
    number: "001-001-000000004",
    lines: [
      { kind: "renta", code: "312", rate: 2, base: 1000 },
      { kind: "iva", code: "1", rate: 30, base: 150 },
    ],
  });
  for (const [id, est] of [
    ["s", "001"],
    ["t", "002"],
  ])
    apply("sale", id, {
      date,
      contactId: "v",
      number: est + "-002-000000044",
      lines: [
        { itemId: "i", qty: 1, price: 250 },
        { itemId: "z", qty: 1, price: 20 },
      ],
    });
  const config = {
    period: "2026-11",
    taxId,
    name,
    establishments: "001, 002",
    confirmed: true,
    records: {
      p: { sustento: "06", auth: "1234567890", related: "NO", payments: ["20"], retAuth: "1234567891" },
      s: { related: "NO", emission: "F", payments: ["20"], zero: { 1: "0" } },
      t: { related: "NO", emission: "F", payments: ["01", "20"], zero: { 1: "6" } },
    },
  };
  return { company: c, config };
}
async function saveForSchema(name, xml) {
  if (process.env.ATS_SCHEMA_FIXTURES)
    await writeFile(join(process.env.ATS_SCHEMA_FIXTURES, name + ".xml"), xml);
}
test("monthly domestic XML groups customer sales by type, distributes branch bases and carries a domestic certificate", async () => {
  const { company, config } = fixture(),
    result = prepareAts(company, config);
  assert.deepEqual(result.errors, []);
  assert.match(result.xml, /<totalVentas>540.00<\/totalVentas>/);
  assert.match(result.xml, /<numeroComprobantes>2<\/numeroComprobantes>/);
  assert.match(result.xml, /<valorRetBienes>45.00<\/valorRetBienes>/);
  assert.match(result.xml, /<valRetAir>20.00<\/valRetAir>/);
  assert.equal(result.xml.match(/<ventasEstab>270.00<\/ventasEstab>/g).length, 2);
  await saveForSchema("ats-with-retention", result.xml);
  const zip = await zipAts(result.xml, result.filename).arrayBuffer();
  assert.equal(new DataView(zip).getUint32(0, true), 0x04034b50);
  if (process.env.ATS_SCHEMA_FIXTURES)
    await writeFile(join(process.env.ATS_SCHEMA_FIXTURES, "ats-archive.zip"), new Uint8Array(zip));
});
test("zero withholding requires explicit 332 and grouped sales retain zero-rated and non-taxable bases", async () => {
  const { company, config } = fixture();
  company.withholdings = [];
  config.records.p.noAir = true;
  let result = prepareAts(company, config);
  assert.deepEqual(result.errors, []);
  assert.match(result.xml, /<codRetAir>332<\/codRetAir>/);
  assert.match(
    result.xml,
    /<baseNoGraIva>20.00<\/baseNoGraIva><baseImponible>20.00<\/baseImponible><baseImpGrav>500.00<\/baseImpGrav>/,
  );
  await saveForSchema("ats-without-retention", result.xml);
  config.records.p.noAir = false;
  result = prepareAts(company, config);
  assert.equal(result.xml, null);
  assert.ok(result.errors.some((e) => e.includes("332")));
});
test("blocks missing classifications, incomplete months, credit notes, cancellations and inconsistent authorizations", () => {
  const { company, config } = fixture();
  delete config.records.t.zero;
  config.records.p.retAuth = "0";
  config.confirmed = false;
  company.creditNotes.push({ id: "nc", number: "NC", date: "2026-11-03" });
  company.documents[0].voidDate = "2026-11-12";
  const r = prepareAts(company, config);
  assert.equal(r.xml, null);
  assert.ok(r.errors.length >= 4);
});
test("an explicitly reviewed month without invoices supports active establishments with zero sales", async () => {
  const { company, config } = fixture();
  config.period = "2026-12";
  const r = prepareAts(company, config);
  assert.deepEqual(r.errors, []);
  assert.match(r.xml, /<totalVentas>0.00<\/totalVentas>/);
  await saveForSchema("ats-empty-month", r.xml);
});
