import {
  h,
  usd,
  qty,
  day,
  humanDate,
  btn,
  opt,
  accountTypes,
  contactTypes,
  docTypes,
  contactName,
} from "./presentation.js";
import { cashAccounts, initialAccounts } from "./engine.js";

const actionTitles = {
  profile: "Datos de la empresa",
  contact: "Contacto",
  item: "Artículo o servicio",
  account: "Nueva cuenta contable",
  payment: "Registrar cobro o pago",
  receipt: "Registrar cobro",
  disbursement: "Registrar pago",
  adjustment: "Ajuste de existencias",
  journal: "Asiento contable",
  reverse: "Reversar asiento",
  reconcile: "Conciliación",
  convert: "Convertir en factura",
  withholding: "Registrar retención",
  closeYear: "Cierre anual",
  closePeriod: "Cerrar período",
  ...docTypes,
};
const dateInput = (value = day(), label = "Fecha", name = "date") =>
  input(name, label, value, 'type="date" required');
const input = (name, label, value = "", attrs = 'required maxlength="150"') =>
  "<label>" + h(label) + '<input name="' + h(name) + '" value="' + h(value) + '" ' + attrs + "></label>";
const select = (name, label, options, required = true) =>
  "<label>" +
  h(label) +
  '<select aria-label="' +
  h(label) +
  '" name="' +
  h(name) +
  '"' +
  (required ? " required" : "") +
  ">" +
  options +
  "</select></label>";
const paymentTerms = [
  ["Plazo", ["Contado", "Crédito"]],
  ["Medio de pago", ["Efectivo", "Transferencia bancaria", "Depósito bancario", "Cheque", "Tarjeta de débito", "Tarjeta de crédito"]],
];
export function paymentTermOptions(selected = "") {
  const options = paymentTerms.map(([group, choices]) =>
    '<optgroup label="' + h(group) + '">' +
    choices.map(choice => opt(choice, choice, selected)).join("") +
    "</optgroup>"
  ).join("");
  const legacy = selected && !paymentTerms.some(([, choices]) => choices.includes(selected))
    ? opt(selected, selected, selected)
    : "";
  return opt("", "Sin especificar", selected) + options + legacy;
}
const paymentTermsSelect = selected =>
  select("terms", "Condiciones de pago", paymentTermOptions(selected), false);
const checkbox = (name, text, checked = false) =>
  '<label class="check-row"><input type="checkbox" name="' +
  h(name) +
  '"' +
  (checked ? " checked" : "") +
  ">" +
  h(text) +
  "</label>";
const numeric = (name, label, value = "", step = ".01", min = "0", required = true) =>
  input(
    name,
    label,
    value,
    'type="number" step="' +
      step +
      '" ' +
      (min !== null ? 'min="' + min + '" ' : "") +
      (required ? "required" : ""),
  );
const memo = (name, label, value = "", required = false) =>
  '<label class="full">' +
  h(label) +
  '<textarea maxlength="450" name="' +
  h(name) +
  '" ' +
  (required ? "required" : "") +
  ">" +
  h(value) +
  "</textarea></label>";
const grid = (content) => '<div class="form-grid">' + content + "</div>";
const fieldset = (heading, content) =>
  '<section class="form-section"><h3>' + h(heading) + "</h3>" + content + "</section>";
const choose = (text) => opt("", text, "");
const values = (map, selected) =>
  Object.entries(map)
    .map(([k, v]) => opt(k, v, selected))
    .join("");
const isoName = (type) => (["receipt", "disbursement"].includes(type) ? "payment" : type);
const accountOptions = (accounts, selected) =>
  accounts.map((a) => opt(a.code, a.code + " · " + a.name, selected)).join("");
const moneyAccount = (a) => cashAccounts.includes(a.code) || a.cashAccount;
const blankLines = '<div id="lines"></div>' + btn("Agregar línea", "add-line");
const docNumber = (c, type) => {
  const prefix = { sale: "FV", quote: "PF", order: "OC", request: "CP" }[type];
  if (!prefix) return "";
  let n = 1;
  const all = new Set(c.documents.filter((d) => d.type === type).map((d) => d.number));
  while (all.has(prefix + "-" + String(n).padStart(6, "0"))) n++;
  return prefix + "-" + String(n).padStart(6, "0");
};
const transactionTypes = ["sale", "purchase", "quote", "order", "request"];
export function formMarkup(type, c, context = {}) {
  const id = context.id || "",
    p =
      type === "profile"
        ? c.profile
        : type === "contact"
          ? c.contacts.find((x) => x.id === id) || {}
          : type === "item"
            ? c.items.find((x) => x.id === id) || {}
            : {};
  const doc = c.documents.find((x) => x.id === id),
    outgoing = type === "sale" || type === "quote";
  const cash = c.accounts.filter(moneyAccount);
  const source = context.mode ? doc : null;
  const link = (name, label, nature) => select(name, label,
    opt("default", "Cuenta general", p[name] || "default") +
    accountOptions(c.accounts.filter(a => a.type === nature && !a.cashAccount && !initialAccounts.some(k => k.code === a.code)), p[name]));
  const optionalText = (name, label, max = 100) => input(name,label,p[name] || "",'maxlength="'+max+'"');
  let content = "",
    requires = [];
  if (type === "profile" || type === "contact") {
    content = grid(
      input("name", "Nombre o razón social", p.name || "") +
        input(
          "taxId",
          type === "profile" ? "RUC" : "Identificación",
          p.taxId || "",
          type === "profile" ? 'inputmode="numeric" pattern="[0-9]{13}" maxlength="13"' : 'maxlength="35"',
        ) +
        (type === "contact" ? select("kind", "Relación", values(contactTypes, p.kind || "both")) : "") +
        input("phone", "Teléfono", p.phone || "", 'type="tel" maxlength="50"') +
        input("email", "Correo electrónico", p.email || "", 'type="email" maxlength="150"') +
        input("address", "Dirección", p.address || "", 'maxlength="250"'),
    );
    if (type === "contact") content += fieldset("Condiciones comerciales", grid(
      optionalText("code","Código",40) + optionalText("category","Grupo") +
      optionalText("seller","Vendedor") + paymentTermsSelect(p.terms) +
      select("priceLevel","Nivel de precio", values({1:"Precio 1",2:"Precio 2",3:"Precio 3",4:"Precio 4"},p.priceLevel || 1)) +
      link("arAccount","Cuenta por cobrar","asset") + link("apAccount","Cuenta por pagar","liability")));
  } else if (type === "item") {
    content = grid(
      input("sku", "Código del artículo", p.sku || "", 'required maxlength="60"') +
        input("name", "Descripción", p.name || "") +
        select(
          "kind",
          "Clase",
          values({ stock: "Producto inventariable", service: "Servicio" }, p.kind || "stock"),
        ) +
        numeric("price", "Precio unitario sin IVA", p.price ?? "", "0.000001") +
        numeric("taxRate", "Tarifa de IVA (%)", p.taxRate ?? ""),
    );
    content += fieldset("Catálogo y precios",grid(
      optionalText("category","Categoría") +
      select("supplierId","Proveedor preferido",opt("default","Sin proveedor preferido",p.supplierId||"default") + c.contacts.filter(x=>x.kind!=="customer"&&!x.archived).map(x=>opt(x.id,x.name,p.supplierId)).join("")) +
      numeric("minimum","Existencia mínima",p.minimum??0,"0.000001") +
      input("expires","Fecha de caducidad",p.expires||"",'type="date"') +
      [2,3,4].map(i=>numeric("price"+i,"Precio "+i+" sin IVA",p["price"+i]??"","0.000001","0",false)).join("") +
      memo("note","Notas del artículo",p.note))) +
      fieldset("Enlace contable",grid(link("stockAccount","Inventario","asset") + link("incomeAccount","Ventas","income") + link("expenseAccount","Costo o gasto","expense")));
  } else if (type === "account") {
    content = grid(
      input("code", "Código", "", 'required maxlength="40" pattern="[0-9]+(\\.[0-9]+)*"') +
        input("name", "Nombre de la cuenta") +
        select("type", "Naturaleza", values(accountTypes, "asset")) +
        checkbox("cashAccount", "Cuenta de caja o bancos"),
    );
  } else if (transactionTypes.includes(type)) {
    const contacts = c.contacts.filter(
      (x) => !x.archived && (x.kind === "both" || x.kind === (outgoing ? "customer" : "supplier")),
    );
    if (!contacts.length)
      requires.push([outgoing ? "Registrar un cliente" : "Registrar un proveedor", "contact"]);
    if (!c.items.some(x => !x.archived)) requires.push(["Registrar un artículo o servicio", "item"]);
    content =
      grid(
        select(
          "contactId",
          outgoing ? "Cliente" : "Proveedor",
          choose("Seleccione un contacto") + contacts.map((x) => opt(x.id, x.name, source?.contactId)).join(""),
        ) +
          input(
            "number",
            type === "purchase" ? "Número del comprobante" : "Número del documento",
            context.mode === "edit" ? source.number : docNumber(c, type),
            'required maxlength="70"',
          ) +
          dateInput(context.mode === "edit" ? source.date : day()) +
          dateInput(context.mode === "edit" ? source.dueDate : "", "Vencimiento", "dueDate").replace(" required", "") +
          input("seller","Vendedor",source?.seller||"",'maxlength="100"') +
          input("shipTo","Dirección de entrega",source?.shipTo||"",'maxlength="250"') +
          input("reference","Referencia / pedido",source?.reference||"",'maxlength="100"') +
          paymentTermsSelect(source?.terms) +
          (outgoing ? select("priceLevel","Nivel de precio",values({1:"Precio 1",2:"Precio 2",3:"Precio 3",4:"Precio 4"},source?.priceLevel||1)) : "") +
          memo("memo", "Observación", source?.memo),
      ) + btn(outgoing ? "Nuevo cliente" : "Nuevo proveedor","inline-master","contact","text-btn") +
        fieldset("Detalle", blankLines + btn("Importar líneas","import-lines") + '<div id="lineSummary" class="totals" aria-live="polite"></div>');
  } else if (isoName(type) === "payment" || type === "withholding") {
    const docs = c.documents.filter(
      (d) =>
        ["sale", "purchase"].includes(d.type) &&
        d.balance > 0 &&
        (type !== "receipt" || d.type === "sale") &&
        (type !== "disbursement" || d.type === "purchase") &&
        (!id || d.id === id),
    );
    if (!docs.length) requires.push(["No hay facturas pendientes para esta operación."]);
    const picker = select(
      "documentId",
      "Documento pendiente",
      choose("Seleccione una factura") +
        docs
          .map((d) => opt(d.id, d.number + " · " + contactName(c, d.contactId) + " · " + usd(d.balance), id))
          .join(""),
    );
    content =
      grid(
        picker +
          dateInput() +
          (type === "withholding"
            ? input("number", "Número de retención", "", 'required maxlength="70"')
            : numeric("amount", "Importe", doc?.balance ?? "") +
              select("account", "Cuenta", accountOptions(cash, "1.1.02")) +
              input("reference", "Referencia", "", 'maxlength="120"')),
      ) + (type === "withholding" ? fieldset("Impuestos retenidos", blankLines) : "");
  } else if (type === "journal") {
    content =
      grid(dateInput() + input("reference", "Referencia", "", 'maxlength="100"') + input("source", "Fuente", "", 'maxlength="100"') + memo("memo", "Concepto", "", true)) +
      fieldset(
        "Detalle del asiento",
        blankLines + '<div id="lineSummary" class="totals" aria-live="polite"></div>',
      );
  } else if (type === "reverse") {
    const j = c.journals.find((x) => x.id === id);
    content =
      '<p class="notice">Se registrará un asiento de reverso para ' +
      h(j?.memo) +
      ".</p>" +
      grid(dateInput() + memo("reason", "Motivo", "", true));
  } else if (type === "adjustment") {
    const stock = c.items.filter((x) => x.kind === "stock");
    if (!stock.length) requires.push(["Registrar un producto inventariable", "item"]);
    content = grid(
      select(
        "itemId",
        "Artículo",
        choose("Seleccione un artículo") + stock.map((i) => opt(i.id, i.sku + " · " + i.name, id)).join(""),
      ) +
        dateInput() +
        numeric("qty", "Cantidad (+ entrada, − salida)", "", "0.000001", null) +
        numeric("unitCost", "Costo unitario de entrada", "", "0.000001", "0", false) +
        checkbox("opening", "Corresponde al inventario inicial") +
        memo("memo", "Motivo", "", true),
    );
  } else if (type === "convert") {
    content = grid(
      input(
        "number",
        doc?.type === "request" ? "Número de la orden de compra" : "Número de la nueva factura",
        docNumber(c, doc?.type === "request" ? "order" : doc?.type === "quote" ? "sale" : "purchase"),
        'required maxlength="70"',
      ) +
        dateInput() +
        dateInput("", "Vencimiento", "dueDate").replace(" required", ""),
    );
  } else if (type === "reconcile") {
    content =
      grid(
        select("account", "Cuenta", accountOptions(cash, "1.1.02")) +
          dateInput(day(), "Fecha de corte") +
          numeric("statementBalance", "Saldo en el estado de cuenta", "", "0.01", null),
      ) +
      fieldset(
        "Movimientos que constan en el estado",
        '<div id="reconcileLines"></div><div id="lineSummary" class="totals" aria-live="polite"></div>',
      );
  } else if (type === "closeYear") {
    content =
      '<p class="notice">El cierre anual transfiere los ingresos y gastos al patrimonio y bloquea los movimientos hasta el 31 de diciembre del año elegido.</p>' +
      grid(
        input(
          "year",
          "Ejercicio fiscal",
          String(Number(day().slice(0, 4)) - 1),
          'type="number" required min="1900" max="9999"',
        ) +
          checkbox(
            "acknowledge",
            "Confirmo el cierre y la transferencia del resultado al patrimonio",
          ).replace('type="checkbox"', 'type="checkbox" required'),
      );
  } else if (type === "closePeriod") {
    content =
      '<p class="notice">El cierre impide registrar o reversar movimientos con fecha igual o anterior al corte. Revise el libro diario antes de continuar.</p>' +
      grid(
        dateInput("", "Fecha de cierre") +
          checkbox("acknowledge", "Confirmo el cierre del período").replace(
            'type="checkbox"',
            'type="checkbox" required',
          ),
      );
  }
  const action =
    type === "closeYear"
      ? "Registrar cierre anual"
      : type === "reverse"
        ? "Registrar reverso"
        : type === "closePeriod"
          ? "Cerrar período"
          : "Guardar";
  const body = requires.length
    ? '<div class="dialog-body">' +
      requires
        .map(([label, action]) => (action ? btn(label, "prerequisite", action) : "<p>" + h(label) + "</p>"))
        .join(" ") +
      "</div>"
    : '<form id="commandForm" data-type="' +
      h(type) +
      '" data-record="' +
      h(id) +
      '"><div class="dialog-body">' +
      content +
      '<p class="error" id="formError" role="alert" hidden></p></div><div class="dialog-actions">' +
      btn("Cancelar", "close") +
      '<button type="submit" class="primary">' +
      h(action) +
      "</button></div></form>";
  return (
    '<div class="dialog-head"><h2 id="dialogTitle">' +
    h((context.mode==="edit"?"Modificar · ":context.mode==="copy"?"Duplicar · ":"") + (type==="convert" && doc?.type==="request" ? "Convertir en orden de compra" : actionTitles[type] || type)) +
    "</h2>" +
    btn("Cerrar", "close", "", "text-btn") +
    "</div>" +
    body
  );
}
export function addLine(form, c, initial) {
  const type = form.dataset.type,
    container = form.querySelector("#lines");
  if (!container) return;
  const el = document.createElement("fieldset");
  el.className = "line-block";
  const del = btn("Quitar", "remove-line", "", "text-btn");
  if (type === "journal") {
    el.innerHTML =
      '<div class="line-head"><strong>Partida</strong>' +
      del +
      "</div>" +
      select(
        "account",
        "Cuenta",
        choose("Seleccione una cuenta") +
          accountOptions(c.accounts.filter((a) => !["1.1.03", "1.1.04", "2.1.01"].includes(a.code))),
      ) +
      grid(
        numeric("debit", "Debe", "", ".01", "0", false) + numeric("credit", "Haber", "", ".01", "0", false),
      );
  } else if (type === "withholding") {
    el.innerHTML =
      '<div class="line-head"><strong>Retención</strong>' +
      del +
      "</div>" +
      grid(
        select("kind", "Impuesto", values({ iva: "IVA", renta: "Renta" }, "iva")) +
          input("code", "Código SRI", "", 'required maxlength="20"') +
          numeric("base", "Base imponible") +
          numeric("rate", "Porcentaje (%)"),
      );
  } else {
    el.innerHTML =
      '<div class="line-head"><strong>Artículo o servicio</strong>' +
      btn("Nuevo artículo","inline-master","item","text-btn") +
      del +
      "</div>" +
      select(
        "itemId",
        "Artículo",
        choose("Seleccione un artículo") + c.items.filter(i=>!i.archived).map((i) => opt(i.id, i.sku + " · " + i.name)).join(""),
      ) +
      '<div class="line-fields">' +
      numeric("qty", "Cantidad", "1", ".000001", ".000001") +
      numeric("price", "Precio unitario", "", "0.000001") +
      numeric("discount", "Descuento USD", "0") +
      numeric("taxRate", "IVA (%)", "") +
      "</div>";
  }
  if(initial) for (const name of ["itemId","qty","price","discount","taxRate"]) {
    const field = el.querySelector('[name="'+name+'"]');
    if (field && initial[name] != null) field.value = initial[name];
  }
  container.append(el);
  refreshTotals(form, c);
}
function numbers(el, name) {
  return Number(el.querySelector('[name="' + name + '"]')?.value) || 0;
}
export function refreshTotals(form, c) {
  const el = form.querySelector("#lineSummary");
  if (!el) return;
  const blocks = [...form.querySelectorAll(".line-block")];
  const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  let totals = [];
  if (form.dataset.type === "journal") {
    const debit = blocks.reduce((s, b) => s + numbers(b, "debit"), 0),
      credit = blocks.reduce((s, b) => s + numbers(b, "credit"), 0);
    totals = [
      ["Debe", debit],
      ["Haber", credit],
      ["Diferencia", debit - credit],
    ];
  } else if (form.dataset.type === "reconcile") {
    const prior =
      c.reconciliations.filter((r) => r.account === form.elements.account.value).at(-1)?.statementBalance ||
      0;
    const cleared = [...form.querySelectorAll('[name="cleared"]:checked')].reduce(
      (s, x) => s + Number(x.dataset.amount),
      0,
    );
    totals = [
      ["Saldo anterior", prior],
      ["Conciliado", prior + cleared],
      ["Diferencia", prior + cleared - Number(form.elements.statementBalance.value)],
    ];
  } else {
    let base = 0,
      tax = 0;
    for (const b of blocks) {
      const line = round(numbers(b, "qty") * numbers(b, "price")) - numbers(b, "discount");
      base += line;
      tax += round((line * numbers(b, "taxRate")) / 100);
    }
    totals = [
      ["Subtotal", base],
      ["IVA", tax],
      ["Total", base + tax],
    ];
  }
  el.innerHTML = totals
    .map(([label, v]) => "<div><span>" + h(label) + "</span><strong>" + usd(v) + "</strong></div>")
    .join("");
}
export function reconcileLines(form, c) {
  const date = form.elements.date.value,
    account = form.elements.account.value,
    cleared = new Set(c.reconciliations.filter((r) => r.account === account).flatMap((r) => r.lines));
  const rows = c.journals.filter(
    (j) => j.date <= date && !cleared.has(j.id) && j.lines.some((l) => l.account === account),
  );
  form.querySelector("#reconcileLines").innerHTML = rows.length
    ? rows
        .map((j) => {
          const amount = j.lines
            .filter((l) => l.account === account)
            .reduce((s, l) => s + l.debit - l.credit, 0);
          return (
            '<label class="check-row"><input name="cleared" data-amount="' +
            h(amount) +
            '" type="checkbox" value="' +
            h(j.id) +
            '">' +
            h(humanDate(j.date) + " · " + j.memo + " · " + usd(amount)) +
            "</label>"
          );
        })
        .join("")
    : '<p class="muted">No hay movimientos por conciliar hasta esta fecha.</p>';
  refreshTotals(form, c);
}
export function formCommand(form) {
  const type = form.dataset.type,
    id = form.dataset.record,
    fd = new FormData(form);
  const data = Object.fromEntries(fd.entries());
  const lines = [...form.querySelectorAll(".line-block")].map((b) =>
    Object.fromEntries([...b.querySelectorAll("[name]")].map((input) => [input.name, input.value])),
  );
  if (lines.length) {
    for (const name of Object.keys(lines[0])) delete data[name];
    data.lines = lines;
  }
  if (transactionTypes.includes(type) || type === "journal" || type === "withholding") data.lines = lines;
  if (type === "contact" || type === "item") {
    if (id) data.id = id;
  }
  for (const key of ["stockAccount","incomeAccount","expenseAccount","arAccount","apAccount","supplierId"]) {
    if(data[key]==="default") data[key]="";
  }
  if (form.dataset.mode==="edit") return {type:"reviseDraft", data:{...data,documentId:id}};
  if (type === "account") data.cashAccount = fd.has("cashAccount");
  if (type === "adjustment") data.opening = fd.has("opening");
  if (type === "reverse") data.journalId = id;
  if (type === "convert") data.documentId = id;
  if (type === "reconcile") {
    data.lines = fd.getAll("cleared");
    delete data.cleared;
  }
  if (type === "closeYear") {
    data.date = data.year + "-12-31";
    delete data.year;
  }
  delete data.acknowledge;
  return { type: isoName(type), data };
}
