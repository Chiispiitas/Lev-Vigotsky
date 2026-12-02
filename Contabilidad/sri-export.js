import { h, opt, download } from "./presentation.js";

// SRI, Ficha Técnica del Esquema Off-line v2.34, tables 4, 6, 17 and 24.
const rateCodes = new Map([
  [5, "5"],
  [8, "8"],
  [12, "2"],
  [13, "10"],
  [14, "3"],
  [15, "4"],
]);
const payments = {
  "01": "Sin utilización del sistema financiero",
  15: "Compensación de deudas",
  16: "Tarjeta de débito",
  17: "Dinero electrónico",
  18: "Tarjeta prepago",
  19: "Tarjeta de crédito",
  20: "Otros con utilización del sistema financiero",
  21: "Endoso de títulos",
};
const buyerTypes = {
  "04": "RUC",
  "05": "Cédula",
  "06": "Pasaporte",
  "07": "Consumidor final",
  "08": "Identificación del exterior",
};
const money = (n) => Number(n).toFixed(2);
function check(condition, message) {
  if (!condition) throw new Error(message);
}
function node(name, value) {
  check(
    !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\r\n]/.test(String(value)),
    "Hay caracteres incompatibles en " + name + ".",
  );
  return "<" + name + ">" + h(value) + "</" + name + ">";
}
function block(name, xml) {
  return "<" + name + ">" + xml + "</" + name + ">";
}
async function accessKey(doc, environment) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(doc.id),
  );
  const numeric = String(
    new DataView(digest).getUint32(0) % 100000000,
  ).padStart(8, "0");
  const raw =
    doc.date.split("-").reverse().join("") +
    "01" +
    doc.issuer.taxId +
    environment +
    doc.number.replaceAll("-", "") +
    numeric +
    "1";
  const remainder =
    11 -
    (raw
      .split("")
      .reverse()
      .reduce((s, n, i) => s + Number(n) * (2 + (i % 6)), 0) %
      11);
  return raw + (remainder === 11 ? 0 : remainder === 10 ? 1 : remainder);
}
function prerequisites(d) {
  check(
    d.type === "sale" && d.status !== "void",
    "Seleccione una venta vigente.",
  );
  check(
    /^\d{3}-\d{3}-\d{9}$/.test(d.number),
    "La venta debe registrarse con su número fiscal de 15 dígitos (establecimiento, punto de emisión y secuencial).",
  );
  check(
    /^\d{10}001$/.test(d.issuer?.taxId) && d.issuer.address,
    "Registre el RUC y la dirección matriz de la empresa antes de contabilizar la factura.",
  );
  check(
    d.contactTaxId && d.contactTaxId.length <= 20,
    "Registre la identificación del cliente antes de contabilizar la factura.",
  );
  check(
    d.lines.every((l) => l.sku && l.sku.length <= 25),
    "El código principal de cada artículo debe contener entre 1 y 25 caracteres.",
  );
}
export async function invoiceXml(d, o) {
  prerequisites(d);
  check(
    ["1", "2"].includes(o.environment) &&
      Object.hasOwn(payments, o.payment) &&
      Object.hasOwn(buyerTypes, o.buyerType) &&
      ["SI", "NO"].includes(o.obligated),
    "Complete los datos del comprobante.",
  );
  if (o.buyerType === "04")
    check(
      /^\d{10}001$/.test(d.contactTaxId),
      "El RUC del cliente debe tener 13 dígitos y terminar en 001.",
    );
  if (o.buyerType === "05")
    check(/^\d{10}$/.test(d.contactTaxId), "Revise la cédula del cliente.");
  if (o.buyerType === "07")
    check(
      d.contactTaxId === "9999999999999",
      "Revise la identificación de consumidor final.",
    );
  const key = await accessKey(d, o.environment),
    [estab, point, seq] = d.number.split("-");
  const issuer =
    node("ambiente", o.environment) +
    node("tipoEmision", 1) +
    node("razonSocial", d.issuer.name) +
    node("ruc", d.issuer.taxId) +
    node("claveAcceso", key) +
    node("codDoc", "01") +
    node("estab", estab) +
    node("ptoEmi", point) +
    node("secuencial", seq) +
    node("dirMatriz", d.issuer.address);
  const groups = new Map();
  let discounts = 0;
  const details = d.lines
    .map((line, i) => {
      const code =
        line.taxRate === 0 ? o.zeroCodes?.[i] : rateCodes.get(line.taxRate);
      check(
        code && (line.taxRate !== 0 || ["0", "6", "7"].includes(code)),
        "Revise la clasificación de IVA de la línea " + (i + 1) + ".",
      );
      const g = groups.get(code) || { base: 0, tax: 0, rate: line.taxRate };
      g.base += Math.round(line.base * 100);
      g.tax += Math.round(line.tax * 100);
      groups.set(code, g);
      discounts += Math.round(line.discount * 100);
      const taxes = block(
        "impuestos",
        block(
          "impuesto",
          node("codigo", "2") +
            node("codigoPorcentaje", code) +
            node("tarifa", money(line.taxRate)) +
            node("baseImponible", money(line.base)) +
            node("valor", money(line.tax)),
        ),
      );
      return block(
        "detalle",
        node("codigoPrincipal", line.sku) +
          node("descripcion", line.name) +
          node("cantidad", Number(line.qty).toFixed(6)) +
          node("precioUnitario", Number(line.price).toFixed(6)) +
          node("descuento", money(line.discount)) +
          node("precioTotalSinImpuesto", money(line.base)) +
          taxes,
      );
    })
    .join("");
  const totalTax = Array.from(groups, ([code, g]) =>
    block(
      "totalImpuesto",
      node("codigo", "2") +
        node("codigoPorcentaje", code) +
        node("baseImponible", money(g.base / 100)) +
        node("tarifa", money(g.rate)) +
        node("valor", money(g.tax / 100)),
    ),
  ).join("");
  const days = Math.round(
    (Date.parse(d.dueDate) - Date.parse(d.date)) / 86400000,
  );
  const terms = block(
    "pagos",
    block(
      "pago",
      node("formaPago", o.payment) +
        node("total", money(d.total)) +
        (days > 0 ? node("plazo", days) + node("unidadTiempo", "dias") : ""),
    ),
  );
  const info =
    node("fechaEmision", d.date.split("-").reverse().join("/")) +
    node("obligadoContabilidad", o.obligated) +
    node("tipoIdentificacionComprador", o.buyerType) +
    node("razonSocialComprador", d.contactName) +
    node("identificacionComprador", d.contactTaxId) +
    (d.contactAddress ? node("direccionComprador", d.contactAddress) : "") +
    node("totalSinImpuestos", money(d.subtotal)) +
    node("totalDescuento", money(discounts / 100)) +
    block("totalConImpuestos", totalTax) +
    node("importeTotal", money(d.total)) +
    node("moneda", "DOLAR") +
    terms;
  return {
    key,
    xml:
      '<?xml version="1.0" encoding="UTF-8"?>\n<factura id="comprobante" version="1.1.0">' +
      block("infoTributaria", issuer) +
      block("infoFactura", info) +
      block("detalles", details) +
      "</factura>",
  };
}
export function openFiscalExport(doc) {
  prerequisites(doc);
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Preparar XML para firma");
  const select = (name, label, options) =>
    "<label>" +
    h(label) +
    '<select required name="' +
    name +
    '"><option value="">Seleccione</option>' +
    Object.entries(options)
      .map(([k, v]) => opt(k, v, ""))
      .join("") +
    "</select></label>";
  dialog.innerHTML =
    '<div class="dialog-head"><h2>Preparar XML para firma</h2><button type="button" class="secondary">Cerrar</button></div>' +
    '<form><div class="dialog-body"><p>' +
    h(doc.number) +
    " · " +
    h(doc.issuer.name) +
    '</p><p>Factura nacional con IVA, régimen general. El archivo se descarga para firma electrónica y envío al SRI.</p><div class="form-grid">' +
    select("environment", "Ambiente SRI", { 1: "Pruebas", 2: "Producción" }) +
    select("obligated", "Obligado a llevar contabilidad", {
      SI: "Sí",
      NO: "No",
    }) +
    select("buyerType", "Identificación del comprador", buyerTypes) +
    select("payment", "Forma de pago", payments) +
    doc.lines
      .map((l, i) =>
        l.taxRate === 0
          ? select("zero" + i, "IVA de " + l.name, {
              0: "Tarifa 0 %",
              6: "No objeto de impuesto",
              7: "Exento",
            })
          : "",
      )
      .join("") +
    '</div><p role="alert"></p></div><div class="dialog-actions"><button class="primary">Descargar XML</button></div></form>';
  document.body.append(dialog);
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const values = Object.fromEntries(new FormData(e.target));
      values.zeroCodes = doc.lines.map((l, i) => values["zero" + i]);
      const { key, xml } = await invoiceXml(doc, values);
      download(key + ".xml", xml, "application/xml");
      dialog.close();
    } catch (error) {
      dialog.querySelector("[role=alert]").textContent = error.message;
    }
  };
}
