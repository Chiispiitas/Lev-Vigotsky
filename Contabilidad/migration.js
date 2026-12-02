import { applyCommand } from "./engine.js";
import { h, table, CSV } from "./presentation.js";

const legacy = new TextDecoder("windows-1252");
const titles = {
  contact: "Clientes y proveedores",
  item: "Inventario",
  account: "Plan de cuentas",
};
const accountTypes = {
  A: "asset",
  P: "liability",
  C: "equity",
  V: "income",
  G: "expense",
};
const schemas = {
  contact: ["COD_EMPRE", "NAME_EMPRE", "TIPO_EMPRE"],
  item: ["COD_ITEM", "DES_ITEM", "PROD_FISI", "PRECIO", "IMPUESTO"],
  account: ["COD_CTA", "NAME_CTA", "TIPO_CTA", "NIVEL_CTA"],
};
function check(condition, message) {
  if (!condition) throw new Error(message);
}

function dbf(buffer) {
  const view = new DataView(buffer),
    bytes = new Uint8Array(buffer);
  check(bytes.length >= 33, "El archivo DBF está incompleto.");
  const count = view.getUint32(4, true),
    header = view.getUint16(8, true),
    size = view.getUint16(10, true);
  check(
    size > 0 &&
      header > 32 &&
      header <= bytes.length &&
      header + count * size <= bytes.length,
    "Longitud DBF inválida.",
  );
  const fields = [];
  let offset = 1;
  for (let p = 32; p < header && bytes[p] !== 13; p += 32) {
    check(p + 32 <= header, "Cabecera DBF inválida.");
    const name = legacy
        .decode(bytes.subarray(p, p + 11))
        .split("\0")[0]
        .trim()
        .toUpperCase(),
      width = bytes[p + 16];
    check(name && width && offset + width <= size, "Campo DBF inválido.");
    fields.push({ name, width, offset });
    offset += width;
  }
  const rows = [];
  for (let p = header; p < header + count * size; p += size) {
    if (bytes[p] === 42) continue;
    check(
      rows.length < 10000,
      "Seleccione un catálogo de hasta 10 000 filas por archivo.",
    );
    rows.push(
      fields.map((f) =>
        legacy
          .decode(bytes.subarray(p + f.offset, p + f.offset + f.width))
          .replace(/\0/g, "")
          .trim(),
      ),
    );
  }
  return { names: fields.map((f) => f.name), rows };
}
function delimited(buffer) {
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    source = legacy.decode(buffer);
  }
  source = source.replace(/^\uFEFF/, "");
  const first = source.split(/\r?\n/, 1)[0],
    separator = ["\t", ";", ","].sort(
      (a, b) => first.split(b).length - first.split(a).length,
    )[0];
  let row = [],
    cell = "",
    quoted = false;
  const all = [];
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"') {
      if (quoted && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && c === separator) {
      row.push(cell.trim());
      cell = "";
    } else if (!quoted && (c === "\r" || c === "\n")) {
      if (c === "\r" && source[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some(Boolean)) all.push(row);
      row = [];
      cell = "";
      check(
        all.length <= 10001,
        "Seleccione un catálogo de hasta 10 000 filas por archivo.",
      );
    } else cell += c;
  }
  check(!quoted, "Revise las comillas de la última fila del archivo.");
  row.push(cell.trim());
  if (row.some(Boolean)) all.push(row);
  const names = (all.shift() || []).map((n) => n.toUpperCase());
  check(
    new Set(names).size === names.length &&
      all.every((r) => r.length === names.length),
    "Hay columnas duplicadas o filas incompletas.",
  );
  return { names, rows: all };
}
export function parseCatalog(buffer, filename) {
  check(buffer.byteLength <= 12 * 1024 * 1024, "El archivo supera los 12 MB.");
  const { names, rows } = /\.dbf$/i.test(filename)
    ? dbf(buffer)
    : delimited(buffer);
  const kind = Object.keys(schemas).find((k) =>
    schemas[k].every((f) => names.includes(f)),
  );
  check(
    kind,
    "No se reconocieron las columnas de los catálogos EMPRESAS, ITEMS o CUENTAS de Mónica 8.5.",
  );
  return {
    kind,
    rows: rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i]]))),
  };
}
function decimal(value) {
  return String(value ?? "")
    .replace(",", ".")
    .trim();
}
function optionalFields(row, fields) {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, key]) => row[key])
      .map(([key, source]) => [key, row[source]]),
  );
}
function catalogEntry(kind, r, company, types) {
  if (kind === "account") {
    check(
      ["D", "S"].includes(r.NIVEL_CTA),
      "Revise el nivel de la cuenta " + r.COD_CTA,
    );
    return {
      code: r.COD_CTA,
      name: r.NAME_CTA,
      type: accountTypes[r.TIPO_CTA],
      group: r.NIVEL_CTA === "S",
    };
  }
  if (kind === "contact") {
    check(
      ["customer", "supplier", "both"].includes(types[r.TIPO_EMPRE]),
      "Seleccione la relación comercial para " + r.COD_EMPRE + ".",
    );
    return {
      code: r.COD_EMPRE,
      name: r.NAME_EMPRE,
      kind: types[r.TIPO_EMPRE],
      priceLevel: r.TIPO_PRE || 1,
      address: [r.DIRECC1, r.DIRECC2, r.DIRECC3].filter(Boolean).join(", "),
      ...optionalFields(r, {
        taxId: "NRO_TRIBUT",
        email: "E_MAIL",
        phone: "NRO_TELEFO",
        category: "COD_CATEG",
        seller: "VENDEDOR",
        terms: "TERMINOS",
      }),
    };
  }
  const item = {
    sku: r.COD_ITEM,
    name: r.DES_ITEM,
    kind: types[r.PROD_FISI],
    price: decimal(r.PRECIO),
    taxRate: decimal(r.IMPUESTO),
    minimum: decimal(r.CANT_MINI) || 0,
    category: r.COD_CATE || "",
    note: [r.COMENTA1, r.COMENTA2, r.COMENTA3].filter(Boolean).join(" "),
  };
  for (const n of [2, 3, 4])
    if (r["PRECIO" + n]) item["price" + n] = decimal(r["PRECIO" + n]);
  if (r.EXPIRACION && r.EXPIRACION !== "00000000")
    item.expires = r.EXPIRACION.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  if (r.PROVEEDOR1) {
    const supplier = company.contacts.find(
      (c) => c.code === r.PROVEEDOR1 && c.kind !== "customer",
    );
    check(
      supplier,
      "Importe primero el proveedor " +
        r.PROVEEDOR1 +
        " para " +
        r.COD_ITEM +
        ".",
    );
    item.supplierId = supplier.id;
  }
  for (const [target, source] of [
    ["incomeAccount", "CTA_VTA"],
    ["expenseAccount", "CTA_CMV"],
    ["stockAccount", "CTA_INVE"],
  ]) {
    if (r[source] && (target !== "stockAccount" || item.kind === "stock")) {
      check(
        company.accounts.some((a) => a.code === r[source]),
        "Importe primero la cuenta " + r[source] + " para " + r.COD_ITEM + ".",
      );
      item[target] = r[source];
    }
  }
  return item;
}
export function planCatalog(source, company, types = {}) {
  const { kind } = source;
  const old =
    kind === "contact"
      ? company.contacts
      : kind === "item"
        ? company.items
        : [...company.accounts, ...(company.accountGroups || [])];
  const normalized = (v) =>
    String(v || "")
      .trim()
      .toUpperCase();
  const known = new Set(
    old.map((x) => normalized(x.sku || x.code)).filter(Boolean),
  );
  const taxIds = new Set(
    kind === "contact" ? old.map((x) => x.taxId).filter(Boolean) : [],
  );
  const skipped = [],
    fresh = [],
    commands = [];
  let existing = 0,
    headings = 0;
  for (const r of source.rows) {
    const code = normalized(r.COD_CTA || r.COD_ITEM || r.COD_EMPRE);
    check(code, "Hay una fila sin código.");
    if (
      known.has(code) ||
      (kind === "contact" && r.NRO_TRIBUT && taxIds.has(r.NRO_TRIBUT))
    ) {
      existing++;
      skipped.push([
        code,
        r.NAME_CTA || r.NAME_EMPRE || r.DES_ITEM,
        known.has(code)
          ? "Código existente o repetido"
          : "Identificación existente o repetida",
      ]);
      continue;
    }
    const entry = catalogEntry(kind, r, company, types);
    fresh.push(entry);
    known.add(code);
    if (entry.group) headings++;
    if (entry.taxId) taxIds.add(entry.taxId);
  }
  let preview = company;
  for (let i = 0; i < fresh.length; i += 40) {
    const command = {
      id: crypto.randomUUID(),
      type: "importCatalog",
      data: { kind, rows: fresh.slice(i, i + 40) },
    };
    try {
      preview = applyCommand(preview, command);
    } catch (error) {
      for (const row of command.data.rows) {
        try {
          applyCommand(preview, { ...command, data: { kind, rows: [row] } });
        } catch (problem) {
          throw new Error((row.code || row.sku) + " · " + problem.message);
        }
      }
      throw error;
    }
    commands.push(command);
  }
  return { commands, fresh, existing, headings, skipped };
}
export function openCatalogImport({ company, detail, save, close, toast }) {
  detail(
    "Importar catálogo de Mónica",
    '<p>Seleccione EMPRESAS.DBF, ITEMS.DBF o CUENTAS.DBF. También puede abrir un CSV o TSV con las mismas columnas. Los saldos iniciales se registran en el diario y en inventario.</p><label>Archivo del catálogo<input type="file" id="legacyFile" accept=".dbf,.csv,.tsv"></label><div id="legacyTypes"></div><div id="legacyPreview" aria-live="polite"></div>',
  );
  const input = document.querySelector("#legacyFile"),
    maps = document.querySelector("#legacyTypes"),
    output = document.querySelector("#legacyPreview");
  let source = null,
    plan = null,
    saving = false;
  const preview = () => {
    plan = null;
    try {
      const types = Object.fromEntries(
        [...maps.querySelectorAll("select")].map((e) => [
          e.dataset.value,
          e.value,
        ]),
      );
      if (Object.values(types).includes("")) {
        output.textContent = "Seleccione la equivalencia de cada tipo.";
        return;
      }
      plan = planCatalog(source, company, types);
      output.innerHTML =
        "<h3>" +
        h(titles[source.kind]) +
        "</h3><p>" +
        plan.fresh.length +
        " para importar · " +
        plan.existing +
        " existentes o repetidos" +
        (plan.headings
          ? " · Incluye " + plan.headings + " cuentas de agrupación"
          : "") +
        ".</p>" +
        (plan.skipped.length
          ? "<details><summary>Ver filas omitidas</summary>" +
            table(
              ["Código", "Nombre", "Motivo"],
              plan.skipped.slice(0, 25).map((r) => r.map(h)),
            ) +
            '<button type="button" class="secondary" id="legacyReport">Descargar lista completa</button></details>'
          : "") +
        table(
          ["Código", "Nombre"],
          plan.fresh.slice(0, 25).map((r) => [h(r.code || r.sku), h(r.name)]),
          "No hay filas nuevas.",
        ) +
        (plan.fresh.length
          ? '<button type="button" class="primary" id="legacyCommit">Importar ' +
            plan.fresh.length +
            " registros</button>"
          : "");
    } catch (e) {
      output.textContent = e.message;
    }
  };
  input.addEventListener("change", async () => {
    source = null;
    plan = null;
    maps.replaceChildren();
    output.textContent = "";
    const file = input.files[0];
    if (!file) return;
    try {
      check(file.size <= 12 * 1024 * 1024, "El archivo supera los 12 MB.");
      source = parseCatalog(await file.arrayBuffer(), file.name);
      if (source.kind !== "account") {
        const contacts = source.kind === "contact",
          key = contacts ? "TIPO_EMPRE" : "PROD_FISI";
        const choices = contacts
          ? [
              ["customer", "Cliente"],
              ["supplier", "Proveedor"],
              ["both", "Ambos"],
            ]
          : [
              ["stock", "Producto físico"],
              ["service", "Servicio"],
            ];
        maps.innerHTML = [...new Set(source.rows.map((r) => r[key]))]
          .map(
            (v) =>
              "<label>Tipo en Mónica · " +
              h(v || "(vacío)") +
              '<select data-value="' +
              h(v) +
              '"><option value="">Seleccionar equivalencia</option>' +
              choices
                .map(
                  ([id, title]) =>
                    '<option value="' + id + '">' + title + "</option>",
                )
                .join("") +
              "</select></label>",
          )
          .join("");
      }
      preview();
    } catch (e) {
      output.textContent = e.message;
    }
  });
  maps.addEventListener("change", preview);
  output.addEventListener("click", async (event) => {
    if (event.target.id === "legacyReport" && plan) {
      CSV("veronica-filas-omitidas", [
        ["Código", "Nombre", "Motivo"],
        ...plan.skipped,
      ]);
      return;
    }
    if (event.target.id !== "legacyCommit" || !plan || saving) return;
    saving = true;
    input.disabled = true;
    maps.querySelectorAll("select").forEach((e) => (e.disabled = true));
    const editor = input.closest("dialog"),
      blockCancel = (e) => e.preventDefault(),
      closer = editor.querySelector('[data-action="close"]');
    editor.addEventListener("cancel", blockCancel);
    if (closer) closer.disabled = true;
    const current = plan;
    let imported = 0;
    try {
      for (const command of current.commands) {
        output.textContent =
          "Importando · " + imported + " de " + current.fresh.length;
        const result = await save(command);
        company = result.company;
        imported += command.data.rows.length;
      }
      close();
      toast(imported + " registros importados.");
    } catch (e) {
      plan = null;
      input.value = "";
      output.textContent =
        imported +
        " registros confirmados. " +
        e.message +
        " Vuelva a seleccionar el archivo para revisar los restantes.";
    } finally {
      saving = false;
      input.disabled = false;
      maps.querySelectorAll("select").forEach((e) => (e.disabled = false));
      editor.removeEventListener("cancel", blockCancel);
      if (closer) closer.disabled = false;
    }
  });
}
