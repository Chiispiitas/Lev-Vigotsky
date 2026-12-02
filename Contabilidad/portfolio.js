import { formatButtons, connectFormats } from "./report-export.js";
import { barcodeSvg } from "./documents.js";
import { openDocumentsAt } from "./engine.js";
import {
  h,
  usd,
  day,
  humanDate,
  table,
  opt,
  info,
  CSV,
} from "./presentation.js";

const norm = (amount) => Math.round(Number(amount) * 100);
const cash = (cents) => cents / 100;
const monetaryTable = (headers, rows, empty) =>
  table(
    headers,
    rows.map((row) =>
      row.map((cell, index) =>
        headers[index].startsWith("#") ? usd(cell) : h(cell),
      ),
    ),
    empty,
  );

export function statement(company, type, contactId, from, to, english = false) {
  const invoices = new Map(
    company.documents
      .filter((d) => d.type === type && d.contactId === contactId)
      .map((d) => [d.id, d]),
  );
  const lookups = new Map();
  const advances = new Map((company.advances || []).filter(a => a.contactId === contactId && a.type === type).map(a => [a.id, a]));
  for (const a of advances.values()) {
    lookups.set(a.id, {invoice: {number: a.memo, controlAccount: a.offset}, description: (english ? "Advance " : "Anticipo ") + a.memo});
  }
  for (const invoice of invoices.values())
    lookups.set(invoice.id, {
      invoice,
      description: (invoice.auxiliary ? (english ? "Debit " : "Débito ") : (english ? "Invoice " : "Factura ")) + invoice.number,
    });
  for (const [records, label] of [
    [company.payments, type === "sale" ? (english ? "Receipt" : "Cobro") : (english ? "Payment" : "Pago")],
    [company.withholdings, english ? "Withholding" : "Retención"],
    [company.creditNotes || [], english ? "Credit note" : "Nota de crédito"],
  ]) {
    for (const record of records) {
      const invoice = invoices.get(record.documentId);
      if (!invoice) continue;
      const ref = record.number || record.reference || "";
      const refund = record.refund ? (english ? " · refund " : " · reembolso ") + usd(record.refund) : "";
      lookups.set(record.id, {
        invoice,
        advanceAccount: advances.get(record.advanceId)?.offset,
        description: [label, ref].filter(Boolean).join(" ") + refund,
      });
    }
  }
  const account = type === "sale" ? "1.1.03" : "2.1.01",
    sign = type === "sale" ? 1 : -1;
  const posted = [...company.journals]
    .filter((j) => j.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
  const rows = [];
  let balance = 0,
    opening = 0;
  for (const entry of posted) {
    const detail = lookups.get(entry.sourceId);
    if (!detail) continue;
    const change =
      sign *
      entry.lines
        .filter((l) => l.account === (detail.invoice.controlAccount || account) || l.account === detail.advanceAccount)
        .reduce((s, l) => s + norm(l.debit) - norm(l.credit), 0);
    balance += change;
    if (from && entry.date < from) {
      opening = balance;
      continue;
    }
    const description =
      (entry.sourceType === "reverse" ? (english ? "Reversal · " : "Reverso · ") : "") + detail.description;
    rows.push([
      humanDate(entry.date),
      description,
      detail.invoice.number,
      cash(Math.max(change, 0)),
      cash(Math.max(-change, 0)),
      cash(balance),
    ]);
  }
  return {
    headers: english ? ["Date","Description","Document","#Increase","#Decrease","#Balance"] : [
      "Fecha",
      "Movimiento",
      "Factura",
      "#Aumento",
      "#Disminución",
      "#Saldo",
    ],
    rows: [["", english ? "Opening balance" : "Saldo anterior", "", 0, 0, cash(opening)], ...rows],
    balance: cash(balance),
  };
}

export function aging(company, type, to, contactId = "") {
  const data = openDocumentsAt(company, to).filter(
    (d) =>
      d.type === type &&
      d.balance > 0 &&
      (!contactId || contactId === d.contactId),
  );
  const holders = new Map(),
    categories = [
      "Por vencer",
      "1–30 días",
      "31–60 días",
      "61–90 días",
      "Más de 90 días",
    ];
  const detail = [];
  for (const doc of data.sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number),
  )) {
    const elapsed = Math.round(
      (Date.parse(to + "T00:00:00Z") - Date.parse(doc.dueDate + "T00:00:00Z")) /
        86400000,
    );
    const index =
      elapsed <= 0
        ? 0
        : elapsed <= 30
          ? 1
          : elapsed <= 60
            ? 2
            : elapsed <= 90
              ? 3
              : 4;
    if (!holders.has(doc.contactId))
      holders.set(doc.contactId, {
        name:
          company.contacts.find((c) => c.id === doc.contactId)?.name ||
          doc.contactName,
        buckets: [0, 0, 0, 0, 0],
      });
    const row = holders.get(doc.contactId);
    row.buckets[index] += norm(doc.balance);
    detail.push([
      row.name,
      doc.number,
      humanDate(doc.dueDate),
      categories[index],
      cash(norm(doc.balance)),
    ]);
  }
  const headers = ["Tercero", ...categories.map((s) => "#" + s), "#Saldo"];
  const combined = [0, 0, 0, 0, 0];
  const rows = [...holders.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, buckets }) => {
      buckets.forEach((amount, index) => (combined[index] += amount));
      return [
        name,
        ...buckets.map(cash),
        cash(buckets.reduce((a, b) => a + b, 0)),
      ];
    });
  const total = cash(combined.reduce((a, b) => a + b, 0));
  if (rows.length) rows.push(["Totales", ...combined.map(cash), total]);
  return { headers, rows, total, detail };
}

function reportDialog(title) {
  const dialog = document.createElement("dialog");
  dialog.className = "portfolio-report";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML =
    '<div class="dialog-head"><h2>' +
    h(title) +
    '</h2><button type="button" class="secondary no-print" data-dismiss>Cerrar</button></div><div class="dialog-body"></div>';
  dialog.querySelector("[data-dismiss]").onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  return { dialog, body: dialog.querySelector(".dialog-body") };
}

export function openPortfolio({ company, type, mode }) {
  const byAge = mode === "aging",
    title = byAge ? "Antigüedad de saldos" : "Estado de cuenta";
  const { dialog, body } = reportDialog(title);
  const invoices = company.documents.filter((d) => d.type === type);
  const ids = new Set(invoices.map((d) => d.contactId));
  const contacts = company.contacts
    .filter(
      (c) =>
        ids.has(c.id) ||
        c.kind === "both" ||
        c.kind === (type === "sale" ? "customer" : "supplier"),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const today = day(),
    name = type === "sale" ? "Cliente" : "Proveedor";
  body.innerHTML =
    '<form class="form-grid no-print">' +
    "<label>" +
    name +
    '<select name="contact" aria-label="' +
    name +
    '">' +
    (byAge ? opt("", "Todos") : "") +
    contacts.map((c) => opt(c.id, c.name)).join("") +
    "</select></label>" +
    (byAge
      ? ""
      : '<label>Desde<input type="date" name="from" value="' +
        h(today.slice(0, 7) + "-01") +
        '"></label>') +
    "<label>" +
    (byAge ? "Fecha de corte" : "Hasta") +
    '<input name="to" type="date" required value="' +
    today +
    '"></label>' + (byAge ? "" : '<label>Idioma<select name="language"><option value="es">Español</option><option value="en">English</option></select></label>') + '</form>' +
    '<div data-report></div><div class="dialog-actions no-print"><button class="secondary" type="button" data-export>Exportar CSV</button>'+formatButtons+'<button class="primary" type="button" data-print>Imprimir</button></div>';
  const form = body.querySelector("form"),
    sheet = body.querySelector("[data-report]"),
    print = body.querySelector("[data-print]"),
    exporter = body.querySelector("[data-export]");
  let downloadModel, csvRows = [],
    filename = "";
  function refresh() {
    const to = form.elements.to.value,
      from = form.elements.from?.value || "",
      contactId = form.elements.contact.value;
    const nameSelected =
      contacts.find((c) => c.id === contactId)?.name || "Todos";
    if (form.elements.from) form.elements.from.max = to;
    form.elements.to.min = from;
    const valid = form.checkValidity() && (byAge || contactId);
    const english = form.elements.language?.value === "en";
    const heading = english ? "Account statement" : title;
    dialog.querySelector("h2").textContent = heading;
    print.disabled = exporter.disabled = !valid;
    for(const button of body.querySelectorAll("[data-format]"))button.disabled=!valid;
    if (!valid) {
      downloadModel=null;
      sheet.innerHTML =
        '<p class="empty">' +
        (contacts.length
          ? "Seleccione un período válido."
          : "No hay contactos registrados.") +
        "</p>";
      return;
    }
    const meta = [
      [english ? "Company" : "Empresa", company.profile.name],
      [english ? (type === "sale" ? "Customer" : "Supplier") : name, nameSelected],
      [english ? "Account" : "Cartera", type === "sale" ? (english ? "Receivable" : "Por cobrar") : (english ? "Payable" : "Por pagar")],
      ...(byAge
        ? []
        : [[english ? "From" : "Desde", from ? humanDate(from) : (english ? "Opening" : "Inicio de operaciones")]]),
      [english ? "Through" : "Corte", humanDate(to)],
    ];
    const record = byAge
      ? aging(company, type, to, contactId)
      : statement(company, type, contactId, from, to, english);
    const detailHeaders = [
      "Tercero",
      "Factura",
      "Vencimiento",
      "Antigüedad",
      "#Saldo",
    ];
    sheet.innerHTML =
      info(meta) +
      monetaryTable(
        record.headers,
        record.rows,
        "Sin saldos pendientes al corte.",
      ) +
      (byAge && record.detail.length
        ? "<h3>Detalle por factura</h3>" +
          monetaryTable(detailHeaders, record.detail)
        : "") +
      (byAge
        ? ""
        : '<div class="totals"><div><span>' + (english ? 'Closing balance' : 'Saldo al corte') + '</span><strong>' +
          usd(record.balance) +
          "</strong></div></div>");
    const clean = (labels) => labels.map((s) => s.replace(/^#/, ""));
    csvRows = [
      [heading],
      ...meta,
      [],
      clean(record.headers),
      ...record.rows,
      ...(byAge && record.detail.length
        ? [[], clean(detailHeaders), ...record.detail]
        : []),
    ];
    filename = (byAge ? "antiguedad" : "estado-cuenta") + "-" + to;
    const mainRows=byAge?record.rows:[...record.rows,["",english?"Closing balance":"Saldo al corte","","","",record.balance]];
    downloadModel={title:heading,filename,meta,tables:[{head:record.headers,rows:mainRows},
      ...(byAge&&record.detail.length?[{title:"Detalle de documentos",head:detailHeaders,rows:record.detail}]:[])]};
  }
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("change", refresh);
  print.onclick = () => window.print();
  exporter.onclick = () => CSV(filename, csvRows);
  connectFormats(body,()=>downloadModel);
  refresh();
}
export function openShelfLabels(company) {
  const { dialog, body } = reportDialog("Etiquetas de inventario");
  dialog.classList.add("shelf-print");
  const items = company.items.filter((i) => i.kind === "stock"),
    copies = new Map();
  body.innerHTML =
    '<div class="no-print"><label>Buscar artículo<input type="search" name="query" placeholder="Código o descripción"></label><div data-options></div></div><div class="shelf-labels"></div><div class="dialog-actions no-print"><button class="primary" type="button" data-print>Imprimir etiquetas</button></div>';
  const choices = body.querySelector("[data-options]"),
    sheets = body.querySelector(".shelf-labels"),
    search = body.querySelector("[name=query]"),
    print = body.querySelector("[data-print]");
  function options() {
    const query = search.value.trim().toLowerCase(),
      visible = items.filter((i) =>
        (i.sku + " " + i.name).toLowerCase().includes(query),
      );
    choices.innerHTML = table(
      ["Código", "Artículo", "Copias"],
      visible.map((i) => [
        h(i.sku),
        h(i.name),
        '<input type="number" aria-label="Copias para ' +
          h(i.name) +
          '" min="0" max="50" step="1" value="' +
          (copies.get(i.id) || 0) +
          '" data-id="' +
          h(i.id) +
          '">',
      ]),
      "Sin artículos coincidentes.",
    );
  }
  function preview() {
    let count = 0;
    const labels = [];
    for (const item of items) {
      const n = copies.get(item.id) || 0;
      if (!n) continue;
      count += n;
      const base = BigInt(Math.round(item.price * 1e6)),
        rate = BigInt(Math.round(item.taxRate * 100));
      const unitCents = (base + 5000n) / 10000n;
      const cents = Number(unitCents + (unitCents * rate + 5000n) / 10000n);
      const label =
        '<article class="shelf-label"><small>' +
        h(company.profile.name) +
        "</small><strong>" +
        h(item.name) +
        "</strong><b>" +
        usd(cash(cents)) +
        "</b><span>IVA incluido · " +
        h(item.sku) +
        "</span>" + barcodeSvg(item.sku) + "</article>";
      labels.push(label.repeat(n));
    }
    print.disabled = !count;
    sheets.innerHTML = labels.join("");
  }
  choices.addEventListener("input", (e) => {
    if (!e.target.matches("input[data-id]")) return;
    const count = Math.max(
      0,
      Math.min(50, Math.trunc(Number(e.target.value) || 0)),
    );
    copies.set(e.target.dataset.id, count);
    if (e.target.value && Number(e.target.value) !== count)
      e.target.value = count;
    preview();
  });
  search.addEventListener("input", options);
  print.onclick = () => window.print();
  options();
  preview();
}
