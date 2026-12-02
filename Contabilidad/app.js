import * as client from "./client.js";
import { reports } from "./engine.js";
import {
  h,
  usd,
  qty,
  day,
  humanDate,
  btn,
  table,
  info,
  opt,
  contactTypes,
  docTypes,
  tag,
  contactName,
  itemName,
  accountName,
  CSV,
  download,
} from "./presentation.js";
import { groups, pages, renderView, reportData } from "./views.js";
import { formMarkup, formCommand, addLine, reconcileLines, refreshTotals } from "./forms.js";

const app = document.querySelector("#app"),
  dialog = document.querySelector("#editor");
const loginPage = app.innerHTML;
let session = null,
  companyId = "",
  record = null,
  busy = false,
  openTrigger = null,
  toastTimer = null,
  waitingForSync = false,
  switching = false;
let page = "home",
  tab = "",
  ledger = "",
  asOf = day(),
  fromDate = "",
  resumeForm = "";
function toast(msg) {
  const t = document.querySelector("#toast");
  clearTimeout(toastTimer);
  t.hidden = false;
  t.textContent = msg;
  toastTimer = setTimeout(() => (t.hidden = true), 5000);
}
function errorAt(selector, error) {
  const e = document.querySelector(selector);
  if (e) {
    e.hidden = false;
    e.textContent = error.message || "No se pudo completar la operación.";
  } else toast(error.message || String(error));
}
function readOnly() {
  const chosen = session?.companies.find((c) => c.id === companyId);
  return !(chosen?.canEdit === true || session?.user.role === "student");
}
function selectedLabel() {
  return (
    record?.company.profile?.name || session?.companies.find((c) => c.id === companyId)?.name || "Mi empresa"
  );
}
function syncLabel() {
  return record?.conflict
    ? "Cambios en conflicto"
    : record?.pending
      ? String(record.pending) + " cambio(s) pendiente(s)"
      : !navigator.onLine || record?.offline
        ? "Sin conexión"
        : "Conectado";
}
function setLogin() {
  record = null;
  session = null;
  companyId = "";
  page = "home";
  tab = "";
  ledger = "";
  asOf = day();
  fromDate = "";
  app.innerHTML = loginPage;
  document.title = "Contabilidad · Lev Vigotsky";
  history.replaceState(null, "", location.pathname + location.search);
}
function shell() {
  const role = session?.user.role === "teacher" ? "Docente" : "Estudiante";
  app.innerHTML =
    '<a class="skip" href="#content">Saltar al contenido</a><div class="workspace"><aside class="sidebar" id="sidebar"><div class="brand"><img src="../assets/site/school-emblem.webp" alt=""><span>Lev Vigotsky<small>Gestión contable</small></span></div><nav aria-label="Módulos">' +
    groups
      .map(
        ([name, keys]) =>
          (name ? '<div class="nav-group">' + h(name) + "</div>" : "") +
          keys
            .map(
              (k) =>
                '<button data-action="nav" class="nav-link" data-id="' + k + '">' + h(pages[k]) + "</button>",
            )
            .join(""),
      )
      .join("") +
    '</nav><div class="account-box">' +
    (session.user.name && session.user.name !== role ? "<small>" + h(role) + "</small>" : "") +
    "<strong>" +
    h(session.user.name || role) +
    "</strong>" +
    btn("Cerrar sesión", "logout", "", "") +
    '</div></aside><main class="main"><header class="topbar"><button type="button" class="secondary menu-toggle" aria-expanded="false" aria-controls="sidebar" data-action="menu">Menú</button><label class="workspace-select"><span>Empresa</span><select id="companyChoice" aria-label="Seleccionar empresa">' +
    session.companies
      .map((c) => opt(c.id, c.id === companyId ? selectedLabel() : c.name, companyId))
      .join("") +
    '</select></label><div class="header-tools"><button class="global-search" type="button" data-action="search" title="Buscar en la empresa (Ctrl+K)">Buscar <kbd>Ctrl K</kbd></button><span class="sync" role="status">' +
    h(syncLabel()) +
    '</span></div></header><div class="content" id="content" tabindex="-1"></div></main></div>';
  render();
}
function reportFrom() {
  return tab === "financial" ? "0001-01-01" : fromDate || "0001-01-01";
}
function render() {
  if (!record) return;
  const c = record.company,
    r = reports(
      c,
      page === "reports" ? asOf : page === "home" ? day() : "9999-12-31",
      page === "reports" ? reportFrom() : undefined,
    );
  const content = document.querySelector("#content");
  if (!content) return;
  let notice = "";
  if (record.conflict)
    notice =
      '<div class="notice">Hay cambios locales pendientes y una versión más reciente de esta empresa. ' +
      btn("Revisar cambios", "review-pending", "", "text-btn") +
      "</div>";
  if (readOnly()) notice += '<p class="notice">Vista docente de la empresa. Acceso de consulta.</p>';
  content.innerHTML =
    notice +
    renderView({
      c,
      r,
      page,
      tab,
      ledger,
      asOf,
      fromDate,
      offlineEnabled: client.offlineEnabled(),
      companyLabel: selectedLabel(),
      readOnly: readOnly(),
    });
  document.title = pages[page] + " · Contabilidad Lev Vigotsky";
  for (const b of document.querySelectorAll(".nav-link")) {
    if (b.dataset.id === page) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  const status = document.querySelector(".sync");
  if (status) status.textContent = syncLabel();
  const opt = document.querySelector("#companyChoice")?.selectedOptions[0];
  if (opt) opt.textContent = selectedLabel();
}
function nav(key, sub = "", push = true) {
  if (!Object.hasOwn(pages, key)) key = "home";
  page = key;
  tab = sub;
  render();
  document.querySelector(".workspace")?.classList.remove("menu-open");
  document.querySelector(".menu-toggle")?.setAttribute("aria-expanded", "false");
  if (push && location.hash !== "#" + page) history.pushState(null, "", "#" + page);
  window.scrollTo(0, 0);
}
async function enter(s) {
  if (!s?.user || !Array.isArray(s.companies) || !s.companies.length)
    throw new Error("No se encontró una empresa asignada a esta cuenta.");
  const id = (s.companies.find((company) => company.canEdit === true) || s.companies[0]).id,
    loaded = await client.loadCompany(id);
  session = s;
  companyId = id;
  record = loaded;
  page = Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : "home";
  shell();
}
async function switchCompany(id) {
  if (switching || busy) return;
  switching = true;
  const selector = document.querySelector("#companyChoice");
  selector.disabled = true;
  const content = document.querySelector("#content");
  if (content) content.inert = true;
  try {
    const fresh = await client.loadCompany(id);
    record = fresh;
    companyId = id;
    tab = "";
    ledger = "";
    shell();
  } catch (e) {
    selector.value = companyId;
    throw e;
  } finally {
    switching = false;
    selector.disabled = false;
    if (content) content.inert = false;
  }
}
function show(markup) {
  if (!dialog.open) openTrigger = document.activeElement;
  dialog.innerHTML = markup;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function close() {
  if (!busy && dialog.open) dialog.close();
}
function detail(heading, body, buttons = "") {
  show(
    '<div class="dialog-head"><h2 id="dialogTitle">' +
      h(heading) +
      "</h2>" +
      btn("Cerrar", "close", "", "text-btn") +
      '</div><div class="dialog-body">' +
      body +
      "</div>" +
      (buttons ? '<div class="dialog-actions">' + buttons + "</div>" : ""),
  );
}
function openForm(type, id = "") {
  if (readOnly()) throw new Error("Esta cuenta tiene acceso de consulta.");
  dialog.dataset.kind = type;
  show(formMarkup(type, record.company, { id }));
  const f = document.querySelector("#commandForm");
  if (!f) return;
  if (["journal", "sale", "purchase", "quote", "order", "withholding"].includes(type)) {
    addLine(f, record.company);
    if (type === "journal") addLine(f, record.company);
  }
  if (type === "reconcile") reconcileLines(f, record.company);
}
function entryDetail(id) {
  const c = record.company,
    j = c.journals.find((x) => x.id === id);
  if (!j) return;
  const body =
    info([
      ["Empresa", selectedLabel()],
      ["Asiento", String(j.number)],
      ["Fecha", humanDate(j.date)],
      ["Concepto", j.memo],
      ...(j.reversedBy ? [["Reversado", humanDate(j.reversedOn)]] : []),
    ]) +
    table(
      ["Cuenta", "#Debe", "#Haber"],
      j.lines.map((l) => [h(l.account + " · " + accountName(c, l.account)), usd(l.debit), usd(l.credit)]),
    );
  detail(
    "Asiento " + j.number,
    body,
    (!readOnly() && !j.reversedBy && j.sourceType !== "reverse"
      ? btn("Reversar asiento", "reverse", id)
      : "") + btn("Imprimir", "print"),
  );
}
function documentDetail(id) {
  const c = record.company,
    d = c.documents.find((x) => x.id === id);
  if (!d) return;
  const isInvoice = ["sale", "purchase"].includes(d.type),
    open = d.balance > 0 && isInvoice;
  let body =
    info([
      ["Empresa", d.issuer?.name || selectedLabel()],
      ["RUC", d.issuer?.taxId],
      ["Fecha", humanDate(d.date)],
      ["Vencimiento", humanDate(d.dueDate)],
      ["Tercero", d.contactName || contactName(c, d.contactId)],
      ["Identificación", d.contactTaxId],
      [
        "Estado",
        {
          pending: "Pendiente",
          paid: "Liquidado",
          partial: "Parcial",
          open: "Abierto",
          converted: "Convertido",
          void: "Anulado",
        }[d.status] || d.status,
      ],
    ]) +
    table(
      ["Artículo", "#Cantidad", "#Precio", "#Descuento", "#IVA", "#Importe"],
      d.lines.map((l) => [
        h(l.name || itemName(c, l.itemId)),
        qty(l.qty),
        qty(l.price),
        usd(l.discount),
        usd(l.tax),
        usd(l.total),
      ]),
    ) +
    '<div class="totals">' +
    [
      ["Subtotal", d.subtotal],
      ["IVA", d.tax],
      ["Total", d.total],
      ...(isInvoice ? [["Saldo", d.balance]] : []),
    ]
      .map(([k, v]) => "<div><span>" + h(k) + "</span><strong>" + usd(v) + "</strong></div>")
      .join("") +
    "</div>";
  if (d.memo) body += "<p>" + h(d.memo) + "</p>";
  if (d.type === "purchase" && d.accessKey) {
    body +=
      info([["Clave de acceso SRI", d.accessKey]]) +
      '<p class="no-print"><a href="https://srienlinea.sri.gob.ec/" target="_blank" rel="noopener noreferrer">Consultar comprobante en SRI en Línea</a></p>';
  }
  const settlements = [
    ...(c.creditNotes || [])
      .filter((n) => n.documentId === id)
      .map((n) => [n.date, "Nota de crédito", n.number, n.applied, n.reversedBy]),
    ...c.payments
      .filter((p) => p.documentId === id)
      .map((p) => [p.date, p.type === "receipt" ? "Cobro" : "Pago", p.reference, p.amount, p.reversedBy]),
    ...c.withholdings
      .filter((w) => w.documentId === id)
      .map((w) => [w.date, "Retención", w.number, w.total, w.reversedBy]),
  ];
  if (settlements.length)
    body +=
      "<h3>Aplicaciones</h3>" +
      table(
        ["Fecha", "Operación", "Referencia", "#Importe", "Estado"],
        settlements.map(([dt, k, ref, amt, rev]) => [
          humanDate(dt),
          k,
          h(ref) || "—",
          usd(amt),
          rev ? "Reversado" : "Aplicado",
        ]),
      );
  const actions = [
    d.type === "sale" ? btn("Comprobante electrónico", "export-sri", d.id) : "",
    isInvoice ? btn("Ver asiento", "entry", d.id) : "",
    !readOnly() && open ? btn(d.type === "sale" ? "Registrar cobro" : "Registrar pago", "settle", d.id) : "",
    !readOnly() && open ? btn("Retención", "withhold", d.id) : "",
    !readOnly() && !isInvoice && d.status === "open" ? btn("Convertir en factura", "convert", d.id) : "",
    d.convertedTo ? btn("Ver factura", "document", d.convertedTo) : "",
    btn("Imprimir", "print"),
  ].join("");
  detail(docTypes[d.type] + " · " + d.number, body, actions);
}
function dataDetail(type, id) {
  const c = record.company;
  if (type === "contact") {
    const x = c.contacts.find((a) => a.id === id);
    if (!x) return;
    const ds = c.documents.filter((d) => d.contactId === id);
    detail(
      x.name,
      info([
        ["Identificación", x.taxId],
        ["Relación", contactTypes[x.kind]],
        ["Dirección", x.address],
        ["Correo", x.email],
        ["Teléfono", x.phone],
      ]) +
        table(
          ["Fecha", "Documento", "#Total", "Estado"],
          ds.map((d) => [
            humanDate(d.date),
            btn(d.number, "document", d.id, "cell-link"),
            usd(d.total),
            tag(d),
          ]),
          "Sin documentos asociados.",
        ),
      readOnly() ? "" : btn("Editar contacto", "edit-contact", id),
    );
  } else {
    const x = c.items.find((a) => a.id === id);
    if (!x) return;
    const balance = reports(c).inventory.find((i) => i.itemId === id);
    detail(
      x.name,
      info([
        ["Código", x.sku],
        ["Clase", x.kind === "stock" ? "Producto" : "Servicio"],
        ["Precio sin IVA", qty(x.price) + " USD"],
        ["Tarifa IVA", qty(x.taxRate) + " %"],
        ...(balance
          ? [
              ["Existencias", qty(balance.qty)],
              ["Costo promedio", qty(balance.averageCost) + " USD"],
              ["Valor en inventario", usd(balance.value)],
            ]
          : []),
      ]),
      readOnly()
        ? ""
        : btn("Editar artículo", "edit-item", id) +
            (x.kind === "stock" ? btn("Ajustar existencias", "adjust", id) : ""),
    );
  }
}
async function save(command) {
  if (readOnly()) throw new Error("Esta cuenta tiene acceso de consulta.");
  if (record.conflict) throw new Error("Revise los cambios pendientes antes de continuar.");
  const result = await client.saveCompany(companyId, record.revision, command);
  record = result;
  render();
  return result;
}
function quickSearch() {
  detail(
    "Buscar en la empresa",
    '<label>Buscar documentos, cuentas, contactos o módulos<input type="search" id="quickQuery" autocomplete="off" placeholder="Número, código o nombre"></label><div id="quickResults"></div>',
  );
  const input = document.getElementById("quickQuery"),
    box = document.getElementById("quickResults"),
    c = record.company;
  const clean = (v) =>
    String(v)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("es");
  const list = [
    ...Object.entries(pages).map(([key, name]) => ["Módulo", name, "nav", key]),
    ...c.documents.map((d) => [
      docTypes[d.type],
      d.number + " · " + (d.contactName || contactName(c, d.contactId)),
      "document",
      d.id,
    ]),
    ...c.contacts.map((x) => ["Contacto", x.name + " " + x.taxId, "contact-detail", x.id]),
    ...c.items.map((x) => ["Artículo", x.sku + " · " + x.name, "item-detail", x.id]),
    ...c.accounts.map((x) => ["Cuenta", x.code + " · " + x.name, "ledger", x.code]),
    ...c.journals.map((x) => ["Asiento", x.number + " · " + x.memo, "entry", x.id]),
  ];
  function filter() {
    const term = clean(input.value.trim());
    const matches = list
      .filter(([kind, name]) => (term ? clean(kind + " " + name).includes(term) : kind === "Módulo"))
      .slice(0, 40);
    box.innerHTML = table(
      ["Tipo", "Resultado"],
      matches.map(([kind, name, action, id]) => [h(kind), btn(name, action, id, "cell-link")]),
      "Sin coincidencias.",
    );
  }
  input.addEventListener("input", filter);
  filter();
  input.focus();
}
document.addEventListener("keydown", (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === "k" &&
    record &&
    !document.querySelector("dialog[open]")
  ) {
    e.preventDefault();
    quickSearch();
  }
});
async function handle(a) {
  const action = a.dataset.action,
    id = a.dataset.id || "",
    c = record?.company;
  if (busy || switching) return;
  switch (action) {
    case "show-password": {
      const input = document.querySelector('[name="password"]');
      const reveal = input.type === "password";
      input.type = reveal ? "text" : "password";
      a.textContent = reveal ? "Ocultar" : "Mostrar";
      a.setAttribute("aria-pressed", String(reveal));
      break;
    }
    case "menu": {
      const open = document.querySelector(".workspace").classList.toggle("menu-open");
      a.setAttribute("aria-expanded", String(open));
      if (open) document.querySelector(".nav-link[aria-current=page]")?.focus();
      break;
    }
    case "search":
      quickSearch();
      break;
    case "nav":
      close();
      nav(id);
      break;
    case "tab":
      tab = id;
      render();
      break;
    case "close":
      close();
      break;
    case "logout":
      busy = true;
      try {
        await client.logout();
        setLogin();
      } finally {
        busy = false;
      }
      break;
    case "form":
      resumeForm = "";
      openForm(id);
      break;
    case "prerequisite":
      resumeForm = dialog.dataset.kind || "";
      openForm(id);
      break;
    case "add-line":
      addLine(document.querySelector("#commandForm"), c);
      break;
    case "remove-line": {
      const f = a.form;
      a.closest(".line-block").remove();
      refreshTotals(f, c);
      break;
    }
    case "document":
      documentDetail(id);
      break;
    case "entry":
      entryDetail(id);
      break;
    case "item-detail":
      dataDetail("item", id);
      break;
    case "contact-detail":
      dataDetail("contact", id);
      break;
    case "edit-item":
      openForm("item", id);
      break;
    case "edit-contact":
      openForm("contact", id);
      break;
    case "settle":
      openForm("payment", id);
      break;
    case "convert":
    case "reverse":
      openForm(action, id);
      break;
    case "withhold":
      openForm("withholding", id);
      break;
    case "adjust":
      openForm("adjustment", id);
      break;
    case "ledger":
      close();
      ledger = id;
      nav("reports", "ledger");
      break;
    case "print":
      window.print();
      break;
    case "adjustments":
      {
        const mod = await import("./adjustments-ui.js");
        await mod.openAdjustments({ company: c, save, kind: id, readOnly: readOnly() });
      }
      break;
    case "pos":
      if (!readOnly()) {
        const mod = await import("./pos.js");
        await mod.openPos({ company: c, save });
      }
      break;
    case "export-sri": {
      const doc = c.documents.find((x) => x.id === id);
      if (doc?.type === "sale") {
        const mod = await import("./sri-export.js");
        await mod.openFiscalExport(doc, { companyId, readOnly: readOnly() || doc.status === "void" });
      }
      break;
    }
    case "sri-import":
      if (!readOnly()) {
        const mod = await import("./sri-import.js");
        await mod.openSriImport({ company: c, save });
      }
      break;
    case "csv": {
      const r = reports(c, asOf, reportFrom()),
        { head, rows } = reportData(c, r, tab, ledger, asOf);
      CSV("informe-" + (tab || "balance") + "-" + asOf, [head.map((x) => x.replace(/^#/, "")), ...rows]);
      break;
    }
    case "forget-review":
      detail(
        "Retirar acceso sin conexión",
        "<p>Al confirmar, se eliminará de este navegador la copia cifrada de esta cuenta. Para volver a trabajar sin conexión, deberá habilitar el dispositivo otra vez.</p>",
        btn("Cancelar", "close") + btn("Eliminar copia de este dispositivo", "forget-confirm", "", "primary"),
      );
      break;
    case "forget-confirm": {
      busy = true;
      try {
        await client.forgetDevice();
        dialog.close();
        record = await client.loadCompany(companyId);
        render();
        toast("Se retiró el acceso sin conexión de este dispositivo.");
      } finally {
        busy = false;
      }
      break;
    }
    case "ats": {
      const mod = await import("./ats.js");
      await mod.openAts({ company: c });
      break;
    }
    case "portfolio": {
      const mod = await import("./portfolio.js");
      const [type, mode] = id.split("-");
      mod.openPortfolio({ company: c, type, mode });
      break;
    }
    case "labels": {
      const mod = await import("./portfolio.js");
      mod.openShelfLabels(c);
      break;
    }
    case "review-pending": {
      const pending = await client.exportPending(companyId);
      detail(
        "Cambios pendientes",
        '<p>Revise las operaciones guardadas en este dispositivo antes de aplicarlas sobre la versión actual.</p><pre class="pending-data">' +
          h(JSON.stringify(pending, null, 2)) +
          "</pre>",
        btn("Descargar y descartar cambios locales", "discard-review") +
          btn("Descargar copia", "export-pending") +
          btn("Aplicar sobre la versión actual", "retry-pending", "", "primary"),
      );
      break;
    }
    case "discard-review":
      detail(
        "Descartar cambios locales",
        "<p>Se descargará una copia de las operaciones pendientes. Al confirmar, la empresa de este dispositivo se reemplazará por la versión guardada en el servidor.</p>",
        btn("Volver", "review-pending") + btn("Confirmar y descartar", "discard-pending", "", "primary"),
      );
      break;
    case "discard-pending": {
      busy = true;
      try {
        const pending = await client.exportPending(companyId);
        download("operaciones-pendientes.json", JSON.stringify(pending, null, 2), "application/json");
        await client.discardPending(companyId);
        record = await client.loadCompany(companyId);
        dialog.close();
        render();
        toast(syncLabel());
      } finally {
        busy = false;
      }
      break;
    }
    case "export-pending":
      download(
        "operaciones-pendientes.json",
        JSON.stringify(await client.exportPending(companyId), null, 2),
        "application/json",
      );
      break;
    case "retry-pending": {
      busy = true;
      try {
        await client.retryPending(companyId);
        record = await client.loadCompany(companyId);
        dialog.close();
        render();
        toast(syncLabel());
      } finally {
        busy = false;
      }
      break;
    }
  }
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-action]");
  if (a) handle(a).catch((err) => errorAt("#formError", err));
});
document.addEventListener("submit", async (e) => {
  if (!["loginForm", "commandForm"].includes(e.target.id)) return;
  e.preventDefault();
  if (busy) return;
  busy = true;
  const form = e.target,
    button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    if (form.id === "loginForm") {
      const s = await client.login(
        form.elements.identifier.value.trim(),
        form.elements.password.value,
        form.elements.offline.checked,
      );
      await enter(s);
      form.reset();
    } else {
      const command = formCommand(form),
        fingerprint = JSON.stringify(command);
      if (form.dataset.fingerprint !== fingerprint) {
        form.dataset.fingerprint = fingerprint;
        form.dataset.commandId = crypto.randomUUID();
      }
      await save({ ...command, id: form.dataset.commandId });
      if (resumeForm) {
        const parent = resumeForm;
        resumeForm = "";
        openForm(parent);
      } else dialog.close();
      toast(
        record.pending ? "Guardado en este dispositivo. Pendiente de sincronizar." : "Operación guardada.",
      );
    }
  } catch (err) {
    errorAt(form.id === "loginForm" ? "#loginError" : "#formError", err);
  } finally {
    button.disabled = false;
    busy = false;
  }
});
document.addEventListener("input", (e) => {
  const input = e.target;
  if (input.matches("[data-filter]")) {
    const term = input.value.trim().toLocaleLowerCase("es");
    const panel = input.closest(".panel");
    let hits = 0;
    for (const row of panel.querySelectorAll("tbody tr")) {
      row.hidden = !row.textContent.toLocaleLowerCase("es").includes(term);
      if (!row.hidden) hits++;
    }
    let note = panel.querySelector(".filter-empty");
    if (!note) {
      note = document.createElement("div");
      note.className = "empty filter-empty";
      note.textContent = "Sin coincidencias.";
      panel.append(note);
    }
    note.hidden = !term || hits > 0 || !panel.querySelector("tbody");
  }
  if (input.form?.id === "commandForm") refreshTotals(input.form, record.company);
});
document.addEventListener("change", (e) => {
  const input = e.target,
    f = input.form,
    c = record?.company;
  if (!c) return;
  if (input.id === "companyChoice") {
    switchCompany(input.value).catch((err) => toast(err.message));
    return;
  }
  if (input.id === "reportFrom" && input.validity.valid) {
    fromDate = input.value;
    render();
    return;
  }
  if (input.id === "reportDate" && input.value && input.validity.valid) {
    asOf = input.value;
    render();
    return;
  }
  if (input.id === "ledgerAccount") {
    ledger = input.value;
    render();
    return;
  }
  if (f?.id !== "commandForm") return;
  if (input.name === "itemId" && input.closest(".line-block")) {
    const item = c.items.find((x) => x.id === input.value),
      line = input.closest(".line-block");
    if (item) {
      line.querySelector('[name="price"]').value = item.price;
      line.querySelector('[name="taxRate"]').value = item.taxRate;
    }
  }
  if (input.name === "documentId" && f.elements.amount) {
    const d = c.documents.find((x) => x.id === input.value);
    f.elements.amount.value = d?.balance ?? "";
  }
  if (f.dataset.type === "reconcile" && ["account", "date"].includes(input.name)) reconcileLines(f, c);
  refreshTotals(f, c);
});
async function refreshSync() {
  if (!companyId) return;
  if (dialog.open || busy || switching) {
    waitingForSync = true;
    return;
  }
  const target = companyId;
  try {
    const fresh = await client.loadCompany(target);
    if (companyId !== target || dialog.open || busy) {
      waitingForSync = true;
      return;
    }
    record = fresh;
    render();
  } catch (err) {
    toast(err.message);
  }
}
dialog.addEventListener("cancel", (e) => {
  if (busy) e.preventDefault();
});
dialog.addEventListener("close", () => {
  openTrigger?.focus?.();
  openTrigger = null;
  resumeForm = "";
  if (waitingForSync) {
    waitingForSync = false;
    setTimeout(refreshSync, 0);
  }
});
window.addEventListener("contabilidad-sync", (e) => {
  if (!record || e.detail?.companyId !== companyId) return;
  Object.assign(record, { pending: e.detail.pending, conflict: e.detail.conflict });
  const s = document.querySelector(".sync");
  if (s) s.textContent = syncLabel();
  if (e.detail.message) toast(e.detail.message);
  refreshSync();
});
window.addEventListener("popstate", () => {
  if (session && !dialog.open) nav(location.hash.slice(1), "", false);
});
for (const evt of ["online", "offline"])
  window.addEventListener(evt, () => {
    const s = document.querySelector(".sync");
    if (s) s.textContent = syncLabel();
  });
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).catch(() => {});
(async () => {
  try {
    const s = await client.restore();
    if (s && !busy && !session) await enter(s);
  } catch (e) {
    errorAt("#loginError", e);
  }
})();
