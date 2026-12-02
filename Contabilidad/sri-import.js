import { applyCommand } from "./engine.js";

const usd = (n) =>
  new Intl.NumberFormat("es-EC", { style: "currency", currency: "USD" }).format(
    n,
  );
const child = (node, name) =>
  Array.from(node?.children || []).find((e) => e.localName === name);
const children = (node, name) =>
  Array.from(node?.children || []).filter((e) => e.localName === name);
const val = (node, name) => child(node, name)?.textContent.trim() || "";
function need(ok, message) {
  if (!ok) throw new Error(message);
}
function xml(source) {
  need(
    !/<!DOCTYPE|<!ENTITY/i.test(source),
    "El archivo contiene declaraciones XML incompatibles.",
  );
  const parsed = new DOMParser().parseFromString(source, "application/xml");
  need(
    !parsed.querySelector("parsererror"),
    "No se pudo leer la estructura XML.",
  );
  return parsed.documentElement;
}
function amount(node, key) {
  const raw = val(node, key);
  need(/^\d+(\.\d{1,6})?$/.test(raw), "Importe inválido en " + key + ".");
  return raw;
}
export function validKey(value) {
  if (!/^\d{49}$/.test(value)) return false;
  const weight = value
    .slice(0, 48)
    .split("")
    .reverse()
    .reduce((s, d, i) => s + Number(d) * (2 + (i % 6)), 0);
  const remainder = 11 - (weight % 11);
  return (
    Number(value.at(-1)) ===
    (remainder === 11 ? 0 : remainder === 10 ? 1 : remainder)
  );
}
export function parseInvoice(source, company) {
  let root = xml(source),
    envelopeKey = "";
  if (root.localName === "autorizacion") {
    need(
      val(root, "estado") === "AUTORIZADO",
      "El archivo de autorización no indica AUTORIZADO.",
    );
    envelopeKey = val(root, "numeroAutorizacion");
    root = xml(val(root, "comprobante"));
  }
  need(
    root.localName === "factura",
    "Seleccione el XML de una factura electrónica ecuatoriana.",
  );
  const seller = child(root, "infoTributaria"),
    info = child(root, "infoFactura");
  const key = val(seller, "claveAcceso"),
    ruc = val(seller, "ruc"),
    buyer = val(info, "identificacionComprador");
  const numberParts = ["estab", "ptoEmi", "secuencial"].map((k) =>
    val(seller, k),
  );
  const [day, month, year] = val(info, "fechaEmision").split("/");
  need(
    validKey(key) &&
      key.slice(0, 8) === day + month + year &&
      key.slice(8, 10) === "01" &&
      key.slice(10, 23) === ruc &&
      key[23] === val(seller, "ambiente") &&
      key.slice(24, 39) === numberParts.join("") &&
      (!envelopeKey || envelopeKey === key),
    "La clave de acceso no coincide con los datos de la factura.",
  );
  need(
    val(seller, "codDoc") === "01" &&
      /^\d{3}-\d{3}-\d{9}$/.test(numberParts.join("-")),
    "Numeración de factura inválida.",
  );
  need(
    company.profile.taxId && buyer === company.profile.taxId,
    "El comprador debe coincidir con el RUC registrado en Mi empresa.",
  );
  const currency = val(info, "moneda").toUpperCase();
  need(
    !currency ||
      [
        "USD",
        "DOLAR",
        "DÓLAR",
        "DOLARES",
        "DÓLARES",
        "DOLAR AMERICANO",
        "DÓLAR AMERICANO",
      ].includes(currency),
    "Se requiere una factura en dólares.",
  );
  const contact = company.contacts.find((c) => c.taxId === ruc);
  const number = numberParts.join("-");
  need(
    !company.documents.some(
      (d) =>
        d.accessKey === key ||
        (d.type === "purchase" &&
          d.contactTaxId === ruc &&
          d.number === number),
    ),
    "La factura ya está registrada.",
  );
  const totalTaxNodes = children(
    child(info, "totalConImpuestos"),
    "totalImpuesto",
  );
  need(
    totalTaxNodes.length &&
      totalTaxNodes.every((t) => val(t, "codigo") === "2"),
    "La importación admite facturas con IVA. Registre otros impuestos por separado.",
  );
  const lines = children(child(root, "detalles"), "detalle").map((d, i) => {
    const taxes = children(child(d, "impuestos"), "impuesto");
    need(
      taxes.length === 1 && val(taxes[0], "codigo") === "2",
      "La línea " + (i + 1) + " debe tener únicamente IVA.",
    );
    return {
      name: val(d, "descripcion"),
      sku: val(d, "codigoPrincipal") || val(d, "codigoAuxiliar"),
      qty: amount(d, "cantidad"),
      price: amount(d, "precioUnitario"),
      discount: amount(d, "descuento"),
      base: amount(d, "precioTotalSinImpuesto"),
      taxRate: amount(taxes[0], "tarifa"),
      taxCategory: val(taxes[0], "codigoPorcentaje"),
      tax: amount(taxes[0], "valor"),
    };
  });
  need(
    lines.length && lines.length <= 250,
    "Se admiten entre 1 y 250 líneas por factura.",
  );
  const taxCents = totalTaxNodes.reduce(
    (s, t) => s + Math.round(Number(amount(t, "valor")) * 100),
    0,
  );
  return {
    sellerName: val(seller, "razonSocial"),
    ruc,
    address: val(seller, "dirMatriz"),
    contact,
    date: [year, month, day].join("-"),
    number,
    key,
    lines,
    subtotal: amount(info, "totalSinImpuestos"),
    tax: taxCents / 100,
    total: amount(info, "importeTotal"),
  };
}
function element(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function makeCommand(company, invoice, choices, dueDate) {
  const { contact, ruc, lines } = invoice;
  const contactId = contact?.id || crypto.randomUUID();
  const contacts = contact
    ? []
    : [
        {
          id: contactId,
          name: invoice.sellerName,
          taxId: ruc,
          kind: "supplier",
          address: invoice.address,
        },
      ];
  const items = [],
    mapped = new Map();
  const purchaseLines = lines.map((line, i) => {
    const choice = choices[i].value;
    need(choice, "Clasifique cada línea o seleccione un artículo existente.");
    let itemId = choice.slice(3);
    if (!choice.startsWith("id:")) {
      const sku = line.sku || "XML-" + invoice.number + "-" + (i + 1);
      const existing = mapped.get(sku);
      need(
        !existing || existing.kind === choice,
        "Use la misma clasificación para el código " + sku + ".",
      );
      if (!existing) {
        const item = {
          id: crypto.randomUUID(),
          sku,
          kind: choice,
          name: line.name,
          price: 0,
          taxRate: line.taxRate,
        };
        items.push(item);
        mapped.set(sku, item);
      }
      itemId = mapped.get(sku).id;
    }
    return {
      itemId,
      qty: line.qty,
      price: line.price,
      discount: line.discount,
      taxRate: line.taxRate,
      taxCategory: line.taxCategory,
    };
  });
  const purchase = {
    date: invoice.date,
    dueDate,
    number: invoice.number,
    contactId,
    accessKey: invoice.key,
    lines: purchaseLines,
    expectedSubtotal: invoice.subtotal,
    expectedTax: invoice.tax,
    expectedTotal: invoice.total,
  };
  const command = {
    id: crypto.randomUUID(),
    type: "importPurchase",
    data: { contacts, items, purchase },
  };
  const preview = applyCommand(company, command).documents.at(-1);
  need(
    preview.lines.every(
      (l, i) =>
        l.base === Number(lines[i].base) && l.tax === Number(lines[i].tax),
    ),
    "El desglose recalculado no coincide con el XML.",
  );
  return command;
}
export function openSriImport({ company, save }) {
  const dialog = element("dialog");
  dialog.setAttribute("aria-label", "Importar factura XML");
  const head = element("div", undefined, "dialog-head"),
    body = element("div", undefined, "dialog-body"),
    actions = element("div", undefined, "dialog-actions");
  head.append(element("h2", "Importar factura XML"));
  const fileLabel = element(
    "label",
    "Factura de compra o autorización del SRI",
  );
  const file = element("input");
  file.type = "file";
  file.accept = ".xml,text/xml,application/xml";
  fileLabel.append(file);
  const preview = element("section"),
    error = element("p");
  error.setAttribute("role", "alert");
  const cancel = element("button", "Cerrar", "secondary"),
    commit = element("button", "Registrar compra", "primary");
  cancel.onclick = () => dialog.close();
  commit.disabled = true;
  body.append(fileLabel, preview, error);
  actions.append(cancel, commit);
  dialog.append(head, body, actions);
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  let invoice, choices, dueDate, pendingCommand;
  file.onchange = async () => {
    preview.replaceChildren();
    error.textContent = "";
    commit.disabled = true;
    pendingCommand = null;
    const selected = file.files[0];
    if (!selected) return;
    try {
      need(selected.size <= 4 * 1024 * 1024, "El archivo supera los 4 MB.");
      const raw = await selected.arrayBuffer();
      const header = new TextDecoder().decode(raw.slice(0, 200));
      const encoding =
        header.match(/encoding=["']([^"']+)["']/i)?.[1] || "utf-8";
      invoice = parseInvoice(
        new TextDecoder(encoding, { fatal: true }).decode(raw),
        company,
      );
      preview.append(
        element("h3", invoice.sellerName),
        element(
          "p",
          invoice.ruc + " · " + invoice.number + " · " + invoice.date,
        ),
        element(
          "p",
          "Subtotal " +
            usd(invoice.subtotal) +
            " · IVA " +
            usd(invoice.tax) +
            " · Total " +
            usd(invoice.total),
        ),
      );
      const dueLabel = element("label", "Vencimiento");
      dueDate = element("input");
      dueDate.type = "date";
      dueDate.min = dueDate.value = invoice.date;
      dueLabel.append(dueDate);
      preview.append(dueLabel);
      choices = invoice.lines.map((line) => {
        const label = element(
          "label",
          line.name + " · " + line.qty + " × " + usd(line.price),
        );
        const select = element("select");
        select.add(new Option("Seleccione la cuenta del artículo", ""));
        select.add(new Option("Crear artículo de inventario", "stock"));
        select.add(new Option("Crear servicio o gasto", "service"));
        for (const item of company.items)
          select.add(new Option(item.sku + " · " + item.name, "id:" + item.id));
        const match = company.items.find(
          (item) =>
            line.sku && item.sku.toUpperCase() === line.sku.toUpperCase(),
        );
        if (match) select.value = "id:" + match.id;
        label.append(select);
        preview.append(label);
        return select;
      });
      if (!invoice.contact)
        preview.append(element("p", "Se creará la ficha del proveedor."));
      commit.disabled = false;
    } catch (e) {
      error.textContent = e.message;
    }
  };
  preview.addEventListener("change", () => {
    pendingCommand = null;
  });
  commit.onclick = async () => {
    commit.disabled = cancel.disabled = file.disabled = true;
    error.textContent = "";
    try {
      pendingCommand ||= makeCommand(company, invoice, choices, dueDate.value);
      await save(pendingCommand);
      dialog.close();
    } catch (e) {
      error.textContent = e.message;
      commit.disabled = cancel.disabled = file.disabled = false;
    }
  };
}
