import { h, opt, day, usd, download } from "./presentation.js";

// SRI: catálogo ATS, tablas 2, 3.10 (06/08/2026), 4, 5, 11, 13 y 20.
const tenders = {
  "01": "Sin sistema financiero",
  15: "Compensación de deudas",
  16: "Tarjeta de débito",
  17: "Dinero electrónico",
  18: "Tarjeta prepago",
  19: "Tarjeta de crédito",
  20: "Otros con sistema financiero",
  21: "Endoso de títulos",
};
const sustento = {
  "01": "Bienes y servicios · crédito de IVA",
  "02": "Bienes y servicios · costo o gasto",
  "03": "Activo fijo · crédito de IVA",
  "04": "Activo fijo · costo o gasto",
  "06": "Inventario · crédito de IVA",
  "07": "Inventario · costo o gasto",
};
const airRates = {
  303: 10,
  "303A": 5,
  304: 10,
  "304A": 10,
  "304B": 10,
  "304C": 10,
  "304D": 10,
  "304E": 10,
  307: 3,
  308: 10,
  309: 3,
  312: 2,
  319: 2,
  320: 10,
};
const ivaFields = {
  10: "valRetBien10",
  20: "valRetServ20",
  30: "valorRetBienes",
  50: "valRetServ50",
  70: "valorRetServicios",
  100: "valRetServ100",
};
const zeroBases = { 0: "baseImponible", 6: "baseNoGraIva", 7: "baseImpExe" };
const fiscal = /^(\d{3})-(\d{3})-(\d{9})$/;
const ruc = /^(?!0{10})\d{10}001$/;
const money = (cents) => (cents / 100).toFixed(2);
const cents = (n) => Math.round(Number(n) * 100);
const dates = (d) => d.split("-").reverse().join("/");
const xml = (name, value) => "<" + name + ">" + h(value) + "</" + name + ">";
const block = (name, body) => "<" + name + ">" + body + "</" + name + ">";
const entries = (o) =>
  Object.entries(o)
    .map(([k, v]) => xml(k, v))
    .join("");
const amounts = (o) =>
  entries(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, money(v)])));
const payXml = (codes) =>
  block("formasDePago", codes.map((c) => xml("formaPago", c)).join(""));
const emptyBases = () => ({
  baseNoGraIva: 0,
  baseImponible: 0,
  baseImpGrav: 0,
  baseImpExe: 0,
});
const isPeriod = (d, p) => d?.slice(0, 7) === p;
const periodDocs = (s, p) =>
  s.documents.filter(
    (d) => !d.auxiliary && ["purchase", "sale"].includes(d.type) && isPeriod(d.date, p),
  );
const branches = (s) =>
  String(s || "")
    .split(/[\s,;]+/)
    .filter(Boolean);
function must(ok, message) {
  if (!ok) throw new Error(message);
}
function numbered(number) {
  const parts = fiscal.exec(number);
  must(
    parts && parts.slice(1).every((n) => Number(n) > 0),
    "Ingrese la numeración fiscal 000-000-000000000 del comprobante autorizado.",
  );
  return parts.slice(1);
}
function authorized(value, date, code, taxId, number) {
  const a = String(value || "");
  if (/^\d{10}$/.test(a) && Number(a) > 0) return "F";
  must(
    /^\d{49}$/.test(a),
    "Falta la autorización de 10 dígitos o la clave de acceso de 49 dígitos.",
  );
  const prefix =
    dates(date).replaceAll("/", "") +
    code +
    taxId +
    "2" +
    number.replaceAll("-", "");
  must(
    a.startsWith(prefix),
    "La clave de producción no coincide con fecha, comprobante, emisor y numeración.",
  );
  const rem =
    11 -
    (Array.from(a.slice(0, 48))
      .reverse()
      .reduce((s, n, i) => s + Number(n) * (2 + (i % 6)), 0) %
      11);
  must(
    Number(a.at(-1)) === (rem === 11 ? 0 : rem === 10 ? 1 : rem),
    "Dígito verificador incorrecto en la clave de acceso.",
  );
  return "E";
}
function taxBases(doc, settings) {
  const bases = emptyBases();
  for (const [i, l] of doc.lines.entries()) {
    let field = "baseImpGrav";
    if (l.taxRate === 0) {
      const category = l.taxCategory || settings.zero?.[i];
      must(
        Object.hasOwn(zeroBases, category),
        "Clasifique la base sin IVA de " + l.name + ".",
      );
      must(
        doc.type !== "sale" || category !== "7",
        "La venta exenta necesita revisión individual.",
      );
      field = zeroBases[category];
    }
    bases[field] += cents(l.base);
  }
  return bases;
}
function retentionDetails(cert, doc, settings, informant) {
  const vat = Object.fromEntries(Object.values(ivaFields).map((k) => [k, 0]));
  let air = "",
    withheld = 0;
  for (const l of cert?.lines || []) {
    if (l.kind === "iva") {
      must(
        Object.hasOwn(ivaFields, l.rate),
        "Retención de IVA fuera de los porcentajes admitidos.",
      );
      vat[ivaFields[l.rate]] += cents(l.amount);
    } else {
      must(
        Object.hasOwn(airRates, l.code) && airRates[l.code] === l.rate,
        "Concepto AIR " +
          l.code +
          " o porcentaje fuera del catálogo doméstico admitido.",
      );
      air += block(
        "detalleAir",
        entries({
          codRetAir: l.code,
          baseImpAir: money(cents(l.base)),
          porcentajeAir: Number(l.rate).toFixed(2),
          valRetAir: money(cents(l.amount)),
        }),
      );
      withheld += cents(l.base);
    }
  }
  if (!air) {
    must(
      settings.noAir === true,
      "Confirme el concepto AIR 332 para la totalidad de la compra sin retención de renta.",
    );
    air = block(
      "detalleAir",
      entries({
        codRetAir: "332",
        baseImpAir: money(cents(doc.subtotal)),
        porcentajeAir: "0.00",
        valRetAir: "0.00",
      }),
    );
  } else
    must(
      withheld === cents(doc.subtotal),
      "La base AIR no cubre toda la factura. Revise el sustento o los conceptos adicionales.",
    );
  let voucher = "";
  if (cert) {
    const [estabRetencion1, ptoEmiRetencion1, secRetencion1] = numbered(
      cert.number,
    );
    authorized(settings.retAuth, cert.date, "07", informant, cert.number);
    voucher = entries({
      estabRetencion1,
      ptoEmiRetencion1,
      secRetencion1,
      autRetencion1: settings.retAuth,
      fechaEmiRet1: dates(cert.date),
    });
  }
  return { vat, air: block("air", air), voucher };
}
function buildRecord(doc, cfg, s, informant, sites, period) {
  const [est, punto, secuencial] = numbered(cfg.number || doc.number),
    id = cfg.taxId || doc.contactTaxId;
  must(["SI", "NO"].includes(cfg.related), "Indique si es parte relacionada.");
  const forms = [...new Set(cfg.payments || [])];
  const needMethod = doc.type === "sale" || cents(doc.total) > 50000;
  must(
    (!needMethod || forms.length) &&
      forms.every((code) => Object.hasOwn(tenders, code)),
    "Seleccione las formas de pago o cobro de la operación.",
  );
  const bases = taxBases(doc, cfg);
  const certs = s.withholdings.filter(
    (r) => r.documentId === doc.id && isPeriod(r.date, period) && !r.reversedBy,
  );
  if (doc.type === "sale") {
    must(
      sites.includes(est),
      "El establecimiento de la factura no figura en la lista del RUC.",
    );
    const tpIdCliente =
      id === "9999999999999"
        ? "07"
        : ruc.test(id)
          ? "04"
          : /^\d{10}$/.test(id)
            ? "05"
            : "";
    must(
      tpIdCliente,
      "Ingrese el RUC, la cédula o la identificación de consumidor final del comprobante.",
    );
    must(
      tpIdCliente !== "07" || cfg.related === "NO",
      "Revise la parte relacionada de la venta a consumidor final.",
    );
    must(
      ["E", "F"].includes(cfg.emission),
      "Seleccione la modalidad de emisión autorizada de la venta.",
    );
    if (certs.length)
      must(
        cfg.paperRetention === true,
        "Verifique que las retenciones recibidas corresponden a comprobantes físicos reportables.",
      );
    let retIva = 0,
      retRenta = 0;
    for (const c of certs)
      for (const l of c.lines) {
        if (l.kind === "iva") retIva += cents(l.amount);
        else retRenta += cents(l.amount);
      }
    return {
      sale: {
        id,
        tpIdCliente,
        related: cfg.related,
        emission: cfg.emission,
        bases,
        iva: cents(doc.tax),
        retIva,
        retRenta,
        forms,
        est,
        number: cfg.number || doc.number,
      },
    };
  }
  must(
    ruc.test(id),
    "La factura de compra ordinaria requiere el RUC del proveedor.",
  );
  must(
    Object.hasOwn(sustento, cfg.sustento),
    "Seleccione el sustento tributario único de la compra.",
  );
  const issued = cfg.issued || doc.date;
  must(
    /^\d{4}-\d{2}-\d{2}$/.test(issued) &&
      issued <= doc.date &&
      new Date(issued + "T12:00:00Z").toISOString().slice(0, 10) === issued,
    "La fecha de emisión debe ser válida y anterior o igual al registro.",
  );
  const auth = cfg.auth || doc.accessKey;
  authorized(auth, issued, "01", id, cfg.number || doc.number);
  must(certs.length <= 1, "La compra tiene varios comprobantes de retención.");
  const ret = retentionDetails(certs[0], doc, cfg, informant);
  let body = entries({
    codSustento: cfg.sustento,
    tpIdProv: "01",
    idProv: id,
    tipoComprobante: "01",
    parteRel: cfg.related,
    fechaRegistro: dates(doc.date),
    establecimiento: est,
    puntoEmision: punto,
    secuencial,
    fechaEmision: dates(issued),
    autorizacion: auth,
  });
  body += amounts({
    ...bases,
    montoIce: 0,
    montoIva: cents(doc.tax),
    ...ret.vat,
    totbasesImpReemb: 0,
  });
  body += block(
    "pagoExterior",
    entries({
      pagoLocExt: "01",
      paisEfecPago: "NA",
      aplicConvDobTrib: "NA",
      pagExtSujRetNorLeg: "NA",
    }),
  );
  if (forms.length && needMethod) body += payXml(forms);
  return {
    purchase: block("detalleCompras", body + ret.air + ret.voucher),
    purchaseKey: id + est + punto + secuencial,
  };
}
export function prepareAts(s, config) {
  const { period, name, taxId } = config,
    sites = branches(config.establishments),
    errors = [];
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period) || period < "2026-09")
    errors.push(
      "El catálogo implementado corresponde a períodos desde septiembre de 2026.",
    );
  if (!ruc.test(taxId))
    errors.push(
      "El informante requiere un RUC de 13 dígitos terminado en 001.",
    );
  if (
    typeof name !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9 ]{4,499}$/.test(name)
  )
    errors.push(
      "La razón social ATS admite de 5 a 500 letras sin tildes, números y espacios.",
    );
  if (
    !sites.length ||
    sites.length > 999 ||
    new Set(sites).size !== sites.length ||
    sites.some((n) => !/^\d{3}$/.test(n) || Number(n) === 0)
  )
    errors.push(
      "Ingrese los códigos únicos de todos los establecimientos activos del RUC.",
    );
  if (!config.confirmed)
    errors.push(
      "Verifique el alcance y la integridad del período antes de exportar.",
    );
  const docs = periodDocs(s, period),
    sales = [],
    purchases = [],
    keys = new Set();
  const blocked = (type, r) =>
    errors.push(
      type +
        " " +
        (r.number || r.id) +
        ": requiere revisión fuera de este exportador.",
    );
  for (const n of s.creditNotes || [])
    if (isPeriod(n.date, period) || isPeriod(n.reversedOn, period))
      blocked("Nota de crédito", n);
  for (const d of s.documents)
    if (isPeriod(d.voidDate, period)) blocked("Anulación", d);
  for (const r of s.withholdings) {
    if (
      isPeriod(r.reversedOn, period) ||
      (isPeriod(r.date, period) && !docs.some((d) => d.id === r.documentId)) ||
      (isPeriod(r.date, period) && r.reversedBy) ||
      (docs.some((d) => d.id === r.documentId) && docMonthDiff(r, period))
    )
      blocked("Retención fuera de período o anulada", r);
  }
  for (const d of docs) {
    try {
      const cfg = config.records?.[d.id] || {};
      must(
        !d.voidDate || d.voidDate.slice(0, 7) > period,
        "Comprobante anulado.",
      );
      const row = buildRecord(d, cfg, s, taxId, sites, period);
      const key = row.sale ? "V" + row.sale.number : "C" + row.purchaseKey;
      must(!keys.has(key), "Numeración fiscal duplicada.");
      keys.add(key);
      if (row.sale) sales.push(row.sale);
      else purchases.push(row.purchase);
    } catch (e) {
      errors.push(d.number + " · " + d.contactName + " — " + e.message);
    }
  }
  if (errors.length) return { errors, xml: null };
  const groups = new Map(),
    bySite = new Map(sites.map((code) => [code, 0]));
  let net = 0;
  for (const sale of sales) {
    const key = [sale.id, sale.tpIdCliente, sale.emission].join("|");
    const g = groups.get(key) || {
      ...sale,
      bases: emptyBases(),
      iva: 0,
      retIva: 0,
      retRenta: 0,
      count: 0,
      forms: new Set(),
    };
    if (g.related !== sale.related)
      return {
        errors: ["Parte relacionada contradictoria para " + sale.id + "."],
        xml: null,
      };
    for (const k of Object.keys(g.bases)) g.bases[k] += sale.bases[k];
    g.iva += sale.iva;
    g.retIva += sale.retIva;
    g.retRenta += sale.retRenta;
    g.count++;
    for (const code of sale.forms) g.forms.add(code);
    groups.set(key, g);
    const sum = Object.values(sale.bases).reduce((a, b) => a + b, 0);
    net += sum;
    bySite.set(sale.est, bySite.get(sale.est) + sum);
  }
  const [year, month] = period.split("-");
  let body = entries({
    TipoIDInformante: "R",
    IdInformante: taxId,
    razonSocial: name,
    Anio: year,
    Mes: month,
    numEstabRuc: String(sites.length).padStart(3, "0"),
    totalVentas: money(net),
    codigoOperativo: "IVA",
  });
  if (purchases.length) body += block("compras", purchases.join(""));
  if (groups.size)
    body += block(
      "ventas",
      [...groups.values()]
        .map((g) =>
          block(
            "detalleVentas",
            entries({ tpIdCliente: g.tpIdCliente, idCliente: g.id }) +
              (g.tpIdCliente === "07" ? "" : xml("parteRelVtas", g.related)) +
              entries({
                tipoComprobante: "18",
                tipoEmision: g.emission,
                numeroComprobantes: g.count,
              }) +
              amounts({
                baseNoGraIva: g.bases.baseNoGraIva,
                baseImponible: g.bases.baseImponible,
                baseImpGrav: g.bases.baseImpGrav,
                montoIva: g.iva,
                montoIce: 0,
                valorRetIva: g.retIva,
                valorRetRenta: g.retRenta,
              }) +
              payXml([...g.forms].sort()),
          ),
        )
        .join(""),
    );
  body += block(
    "ventasEstablecimiento",
    [...bySite]
      .map(([codEstab, value]) =>
        block("ventaEst", entries({ codEstab, ventasEstab: money(value) })),
      )
      .join(""),
  );
  return {
    errors: [],
    xml: '<?xml version="1.0" encoding="UTF-8"?>\n' + block("iva", body),
    filename: "AT" + month + year,
  };
}
function docMonthDiff(record, period) {
  return record.date.slice(0, 7) !== period;
}
// Single-file, uncompressed ZIP (PKWARE method 0), supported on offline Android browsers.
export function zipAts(xmlText, filename) {
  const encoder = new TextEncoder(),
    data = encoder.encode(xmlText),
    name = encoder.encode(filename + ".xml");
  let crc = 0xffffffff;
  for (const b of data) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  crc = (crc ^ 0xffffffff) >>> 0;
  const header = new Uint8Array(30 + name.length),
    dir = new Uint8Array(46 + name.length),
    end = new Uint8Array(22);
  function descriptor(bytes, central) {
    const v = new DataView(bytes.buffer),
      offset = central ? 2 : 0;
    v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
    if (central) v.setUint16(4, 20, true);
    v.setUint16(4 + offset, 20, true);
    v.setUint16(12 + offset, 33, true); // 1980-01-01
    v.setUint32(14 + offset, crc, true);
    v.setUint32(18 + offset, data.length, true);
    v.setUint32(22 + offset, data.length, true);
    v.setUint16(26 + offset, name.length, true);
    bytes.set(name, central ? 46 : 30);
  }
  descriptor(header, false);
  descriptor(dir, true);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, 1, true);
  e.setUint16(10, 1, true);
  e.setUint32(12, dir.length, true);
  e.setUint32(16, header.length + data.length, true);
  return new Blob([header, data, dir, end], { type: "application/zip" });
}
const select = (key, label, options, chosen = "") =>
  "<label>" +
  h(label) +
  '<select data-field="' +
  key +
  '">' +
  opt("", "Seleccione…", chosen) +
  Object.entries(options)
    .map(([v, t]) => opt(v, v + " · " + t, chosen))
    .join("") +
  "</select></label>";
const input = (key, label, value = "", type = "text") =>
  "<label>" +
  h(label) +
  '<input data-field="' +
  key +
  '" type="' +
  type +
  '" value="' +
  h(value) +
  '"></label>';
const check = (key, label) =>
  '<label class="device-option"><input type="checkbox" data-field="' +
  key +
  '">' +
  h(label) +
  "</label>";
function rowForm(company, d) {
  const buying = d.type === "purchase",
    certs = company.withholdings.filter(
      (w) => w.documentId === d.id && !w.reversedBy,
    );
  const zero = d.lines
    .map((l, i) =>
      l.taxRate || l.taxCategory
        ? ""
        : select(
            "zero-" + i,
            "IVA de " + l.name,
            buying
              ? { 0: "Tarifa 0 %", 6: "No objeto", 7: "Exento" }
              : { 0: "Tarifa 0 %", 6: "No objeto" },
          ),
    )
    .join("");
  const methods =
    "<fieldset><legend>Formas de " +
    (buying ? "pago" : "cobro") +
    "</legend>" +
    Object.entries(tenders)
      .map(
        ([code, label]) =>
          '<label class="device-option"><input type="checkbox" data-tender="' +
          code +
          '">' +
          h(code + " · " + label) +
          "</label>",
      )
      .join("") +
    "</fieldset>";
  return (
    '<details data-doc="' +
    h(d.id) +
    '"><summary>' +
    h(d.type === "purchase" ? "Compra " : "Venta ") +
    h(d.number) +
    " · " +
    h(d.contactName) +
    " · " +
    usd(d.total) +
    '</summary><div class="form-grid">' +
    input("number", "Número en el comprobante fiscal", d.number) +
    input("taxId", "Identificación en el comprobante", d.contactTaxId) +
    select("related", "Parte relacionada", { SI: "Sí", NO: "No" }) +
    (buying
      ? select("sustento", "Sustento tributario", sustento) +
        input("issued", "Fecha de emisión", d.date, "date") +
        input("auth", "Autorización del proveedor", d.accessKey || "")
      : select("emission", "Emisión del comprobante fiscal", {
          F: "Física",
          E: "Electrónica reportable",
        })) +
    zero +
    (buying && certs.length
      ? input("retAuth", "Autorización de la retención " + certs[0].number)
      : "") +
    "</div>" +
    (buying && !certs.some((c) => c.lines.some((l) => l.kind === "renta"))
      ? check(
          "noAir",
          "El concepto AIR de toda la compra es 332 · no sujeta a retención de renta.",
        )
      : "") +
    (!buying && certs.length
      ? check(
          "paperRetention",
          "Las retenciones recibidas son físicas y corresponden a este módulo.",
        )
      : "") +
    (!buying || cents(d.total) > 50000 ? methods : "") +
    "</details>"
  );
}
export function openAts({ company }) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Anexo Transaccional Simplificado");
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  const period = day().slice(0, 7);
  dialog.innerHTML =
    '<div class="dialog-head"><h2>Preparar ATS mensual</h2><button class="secondary" data-close>Cerrar</button></div>' +
    '<div class="dialog-body"><div class="form-grid">' +
    input("period", "Período contable", period, "month") +
    input("taxId", "RUC del informante", company.profile.taxId) +
    input("name", "Razón social en formato ATS", company.profile.name) +
    input(
      "establishments",
      "Códigos de establecimientos activos, separados por coma",
    ) +
    "</div><h3>Facturas del mes</h3><div data-records></div><p>Revise las facturas nacionales reportables y sus formas de pago. Las operaciones con ICE, importaciones, exportaciones, compensaciones, notas, anulados y módulos especiales requieren preparación adicional.</p>" +
    check(
      "confirmed",
      "Confirmo que este mes solo incluye las operaciones nacionales aquí detalladas, con comprobantes autorizados reportables en el ATS y los datos de sus originales.",
    ) +
    '<div data-errors role="alert"></div><div class="dialog-actions"><button type="button" class="secondary" data-export="xml">Descargar XML</button><button type="button" class="primary" data-export="zip">Descargar ZIP</button></div></div>';
  const field = (k) => dialog.querySelector('[data-field="' + k + '"]');
  const issues = dialog.querySelector("[data-errors]"),
    records = dialog.querySelector("[data-records]");
  function showPeriod() {
    const p = field("period").value,
      docs = periodDocs(company, p);
    records.innerHTML = docs.length
      ? docs.map((d) => rowForm(company, d)).join("")
      : "<p>No hay facturas registradas en este mes.</p>";
    issues.textContent = "";
    field("confirmed").checked = false;
  }
  function collect() {
    const options = {
      period: field("period").value,
      taxId: field("taxId").value,
      name: field("name").value,
      establishments: field("establishments").value,
      confirmed: field("confirmed").checked,
      records: {},
    };
    for (const row of records.querySelectorAll("[data-doc]")) {
      const fields = {
        zero: {},
        payments: [...row.querySelectorAll("[data-tender]:checked")].map(
          (n) => n.dataset.tender,
        ),
      };
      for (const el of row.querySelectorAll("[data-field]")) {
        if (el.dataset.field.startsWith("zero-"))
          fields.zero[el.dataset.field.slice(5)] = el.value;
        else
          fields[el.dataset.field] =
            el.type === "checkbox" ? el.checked : el.value;
      }
      options.records[row.dataset.doc] = fields;
    }
    return options;
  }
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  field("period").onchange = showPeriod;
  for (const button of dialog.querySelectorAll("[data-export]")) {
    button.onclick = () => {
      const result = prepareAts(company, collect());
      if (result.errors.length) {
        issues.innerHTML =
          "<h3>Pendiente de revisión</h3><ul>" +
          result.errors.map((e) => "<li>" + h(e) + "</li>").join("") +
          "</ul>";
        return;
      }
      const zip = button.dataset.export === "zip";
      download(
        result.filename + (zip ? ".zip" : ".xml"),
        zip ? zipAts(result.xml, result.filename) : result.xml,
        zip ? "application/zip" : "application/xml;charset=utf-8",
      );
      issues.textContent =
        "Archivo generado para el período " + field("period").value + ".";
    };
  }
  showPeriod();
  dialog.showModal();
}
