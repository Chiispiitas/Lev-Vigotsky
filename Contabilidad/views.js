import {
  h,
  usd,
  qty,
  day,
  humanDate,
  btn,
  title,
  panel,
  table,
  info,
  opt,
  accountTypes,
  contactTypes,
  docTypes,
  tag,
  contactName,
  itemName,
  accountName,
} from "./presentation.js";

export const pages = {
  home: "Resumen",
  sale: "Facturación",
  quote: "Estimados",
  purchase: "Compras",
  inventory: "Inventario",
  ar: "Cuentas por cobrar",
  ap: "Cuentas por pagar",
  bank: "Cuentas corrientes",
  pos: "Punto de venta",
  guide: "Guías de remisión",
  journal: "Contabilidad",
  reports: "Informes",
  directory: "Clientes y proveedores",
  settings: "Parámetros",
};
export const groups = [
  ["", ["home"]],
  ["Operaciones", ["sale", "quote", "inventory", "purchase", "ar", "ap", "bank", "pos", "guide"]],
  ["Libros e informes", ["journal", "reports"]],
  ["Administración", ["directory", "settings"]],
];
const sortDate = (xs) => [...xs].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
const blockMetrics = (entries) =>
  '<div class="metrics">' +
  entries
    .map(
      ([label, value]) =>
        '<div class="metric"><span>' + h(label) + "</span><strong>" + h(value) + "</strong></div>",
    )
    .join("") +
  "</div>";
const search = (placeholder) =>
  '<div class="toolbar"><input type="search" data-filter placeholder="' +
  h(placeholder) +
  '" aria-label="' +
  h(placeholder) +
  '"></div>';
const tabs = (items, current) =>
  '<div class="tabs" role="tablist">' +
  items
    .map(
      ([value, label]) =>
        '<button type="button" role="tab" aria-selected="' +
        String(current === value) +
        '" data-action="tab" data-id="' +
        h(value) +
        '">' +
        h(label) +
        "</button>",
    )
    .join("") +
  "</div>";
const accountList = (c, filter = "") => c.accounts.filter((a) => !filter || a.type === filter);
const documentTable = (c, docs, empty, includeType = false) =>
  table(
    ["Fecha", ...(includeType ? ["Tipo"] : []), "Documento", "Tercero", "#Total", "#Saldo", "Estado"],
    sortDate(docs).map((d) => [
      humanDate(d.date),
      ...(includeType ? [docTypes[d.type] || h(d.type)] : []),
      btn(d.number, "document", d.id, "cell-link"),
      h(contactName(c, d.contactId)),
      usd(d.total),
      ["quote","order","request"].includes(d.type) ? "—" : usd(d.balance),
      tag(d),
    ]),
    empty,
  );
const journalTable = (c, js) =>
  table(
    ["Fecha", "Concepto", "#Debe", "#Haber"],
    sortDate(js).map((j) => [
      humanDate(j.date),
      btn(j.memo || "Asiento", "entry", j.id, "cell-link"),
      usd(j.lines.reduce((s, l) => s + l.debit, 0)),
      usd(j.lines.reduce((s, l) => s + l.credit, 0)),
    ]),
    "Todavía no hay asientos en el libro diario.",
  );
const paymentsTable = (c, ps) =>
  table(
    ["Fecha", "Documento", "Cuenta", "Referencia", "#Importe", "Estado"],
    sortDate(ps).map((p) => {
      const d = c.documents.find((d) => d.id === p.documentId);
      return [
        humanDate(p.date),
        d ? btn(d.number, "document", d.id, "cell-link") : "—",
        h(accountName(c, p.account)),
        btn(p.reference || "Ver recibo", "print-receipt", p.id, "cell-link"),
        usd(p.amount),
        p.reversedBy ? "Reversado" : "Aplicado",
      ];
    }),
    "No se han registrado pagos ni cobros.",
  );
export const reportTabs = [
  ["trial", "Balance de comprobación"],
  ["ledger", "Libro mayor"],
  ["financial", "Estado de situación"],
  ["income", "Resultados"],
  ["tax", "IVA"],
];
export function dashboardSummary(company, report, date) {
  const cash = report.trialBalance
    .filter(account => ["1.1.01", "1.1.02"].includes(account.code) || account.cashAccount)
    .reduce((total, account) => total + account.balance, 0);
  return {
    metrics: [
      ["Disponibilidades", usd(cash)],
      ["Por cobrar", usd(report.receivables)],
      ["Por pagar", usd(report.payables)],
      ["Ventas acumuladas", usd(report.sales)],
      ["Resultado acumulado", usd(report.profit)],
    ],
    journals: sortDate(company.journals.filter(entry => entry.date <= date)).slice(0, 6),
  };
}
export function renderView(state) {
  const { c, r, page, tab, readOnly, asOf, fromDate, ledger, companyLabel } = state;
  const add = (label, action, id = "") => (readOnly ? "" : btn(label, action, id, "primary"));
  const ops = (label, action, id = "") => (readOnly ? "" : btn(label, action, id));
  const namespace = (group) => title(pages[page], group);
  switch (page) {
    case "home": {
      const {metrics, journals} = dashboardSummary(c, r, day());
      return (
        title("Resumen", companyLabel, btn("Exportar PDF", "print-summary") + ops("Nueva venta", "form", "sale")) +
        '<section class="dashboard-hero"><div><p class="kicker">Disponibilidades</p><div class="balance">' +
        metrics[0][1] +
        "</div><small>Saldo en caja y bancos al " +
        humanDate(day()) +
        "</small></div>" +
        btn("Ver caja y bancos", "nav", "bank") +
        "</section>" +
        blockMetrics(metrics.slice(1)) +
        panel(
          "Movimientos recientes",
          journalTable(c, journals),
          btn("Libro diario", "nav", "journal", "text-btn"),
        ) +
        (readOnly
          ? ""
          : panel(
              "Registrar operación",
              '<div class="panel-body quick-actions">' +
                ops("Factura de venta", "form", "sale") +
                ops("Factura de compra", "form", "purchase") +
                ops("Cobro o pago", "form", "payment") +
                ops("Asiento contable", "form", "journal") +
                "</div>",
            ))
      );
    }
    case "pos": {
      const tills = [...(c.tills || [])].reverse();
      const open = tills.find(t => t.status === "open");
      return title("Punto de venta","Operaciones",add(open ? "Registrar venta de mostrador" : "Abrir caja","pos")) +
        panel("Cajas",table(["Apertura","Cajero","Estado","#Fondo inicial","#Esperado al cierre","#Contado","#Diferencia"],tills.map(t =>
          [btn(humanDate(t.date),"print-till",t.id,"cell-link"),h(t.cashier||"—"),t.status === "closed" ? "Cerrada" : "Abierta",usd(t.opening),t.status === "closed" ? usd(t.expected) : "—",
           t.status === "closed" ? usd(t.counted) : "—",t.status === "closed" ? usd(t.variance) : "—"]),"Todavía no hay aperturas de caja.")) +
        panel("Ventas de mostrador",documentTable(c,c.documents.filter(d => d.tillId),"Todavía no hay ventas de mostrador."));
    }
    case "quote": {
      return title("Estimados","Operaciones",btn("Reportes","commerce-report","estimados") + add("Nueva proforma","form","quote")) +
        panel("",search("Buscar número o cliente") + documentTable(c,c.documents.filter(d=>d.type==="quote"),"Todavía no hay estimados."));
    }
    case "guide":
      return title(pages.guide,"Operaciones",ops("Nueva guía","transport-guides"))+
        panel("",search("Buscar guía, placa o transportista")+table(["Fecha","Guía","Transportista","Placa","Destinatarios","Estado",""],
          sortDate(c.transportGuides||[]).map(g=>[humanDate(g.date),btn(g.number,"print-guide",g.id,"cell-link"),h(g.carrier),h(g.plate),
            g.recipients.map(r=>h(r.name)).join(", "),g.status==="void"?"Anulada":"Registrada",!readOnly && g.status!=="void"?btn("Anular","void-guide",g.id,"cell-link"):""]),"No hay guías de remisión registradas."));
    case "sale":
    case "purchase": {
      const sale = page === "sale",
        secondary = sale ? "quote" : "order",
        kind = !sale && tab === "request" ? tab : tab === secondary ? secondary : page;
      const docs = c.documents.filter((d) => d.type === kind && !d.auxiliary),
        label = docTypes[kind];
      return (
        title(
          pages[page],
          "Operaciones",
          btn("Reportes", "commerce-report", page) + (sale ? ops("Facturas en lote","commerce-batch") : "") +
          btn("Notas de crédito", "adjustments", sale ? "sale" : "purchase") + btn("Abrir RIDE XML", "open-ride-xml") +
            (sale ? ops("Punto de venta", "pos") : ops("Importar XML", "sri-import")) +
            add(
              kind === "request" ? "Nueva cotización a proveedor" : kind === "order" ? "Nueva orden" : kind === "quote" ? "Nueva proforma" : "Nueva factura",
              "form",
              kind,
            ),
        ) +
        tabs(
          [
            [page, "Facturas"],
            [secondary, sale ? "Proformas / estimados" : "Órdenes de compra"], ...(!sale?[["request","Cotizaciones a proveedor"]]:[]),
          ],
          kind,
        ) +
        panel(
          "",
          search("Buscar número, tercero o estado") +
            documentTable(c, docs, "No hay documentos registrados."),
        )
      );
    }
    case "ar":
    case "ap": {
      const isAR = page === "ar",
        ds = c.documents.filter((d) => d.type === (isAR ? "sale" : "purchase")),
        ids = new Set(ds.map((d) => d.id)),
        open = ds.filter((d) => d.balance > 0);
      const section = tab === "payments" ? tab : "open";
      const total = open.reduce((s, d) => s + d.balance, 0),
        late = open.filter((d) => d.dueDate && d.dueDate < day());
      return (
        title(
          pages[page],
          "Cartera",
          btn("Pagos y débitos", "treasury", isAR ? "ar" : "ap") +
            btn("Estado de cuenta", "portfolio", (isAR ? "sale" : "purchase") + "-statement") +
            btn("Antigüedad de saldos", "portfolio", (isAR ? "sale" : "purchase") + "-aging") +
            add(isAR ? "Registrar cobro" : "Registrar pago", "form", isAR ? "receipt" : "disbursement"),
        ) +
        blockMetrics([
          ["Saldo pendiente", usd(total)],
          ["Saldo vencido", usd(late.reduce((s, d) => s + d.balance, 0))],
          ["Documentos abiertos", open.length],
          ["Documentos vencidos", late.length],
        ]) +
        tabs(
          [
            ["open", "Pendientes"],
            ["payments", isAR ? "Cobros" : "Pagos"],
          ],
          section,
        ) +
        panel(
          "",
          search("Buscar en cartera") +
            (section === "open"
              ? documentTable(c, open, "No hay saldos pendientes.")
              : paymentsTable(
                  c,
                  c.payments.filter((p) => ids.has(p.documentId)),
                )),
        )
      );
    }
    case "inventory": {
      const section = tab === "movements" ? tab : "items";
      const stock = new Map(r.inventory.map((i) => [i.itemId, i]));
      const rows = c.items.map((i) => {
        const s = stock.get(i.id);
        return [
          h(i.sku),
          btn(i.name + (i.archived ? " · Archivado" : ""), "item-detail", i.id, "cell-link"),
          i.kind === "service" ? "Servicio" : "Producto",
          i.kind === "service" ? "—" : qty(s?.qty),
          usd(i.price),
          i.kind === "service" ? "—" : usd(s?.value),
        ];
      });
      const movements = c.stockMovements || c.movements || [];
      return (
        title(
          pages[page],
          "Operaciones",
          btn("Reportes","commerce-report","inventory") + btn("Órdenes de compra","inventory-purchases","order") + btn("Cotizaciones a proveedor","inventory-purchases","request") + btn("Etiquetas", "labels") +
            ops("Ajustar existencias", "form", "adjustment") +
            add("Nuevo artículo", "form", "item"),
        ) +
        tabs(
          [
            ["items", "Artículos y servicios"],
            ["movements", "Kárdex"],
          ],
          section,
        ) +
        panel(
          "",
          search("Buscar artículo o referencia") +
            (section === "items"
              ? table(
                  ["Código", "Descripción", "Clase", "#Existencias", "#Precio", "#Valor en stock"],
                  rows,
                  "Registre su primer artículo o servicio.",
                )
              : table(
                  ["Fecha", "Artículo", "Referencia", "#Cantidad", "#Costo"],
                  sortDate(movements).map((m) => [
                    humanDate(m.date),
                    h(itemName(c, m.itemId)),
                    h(
                      c.documents.find((d) => d.id === m.sourceId)?.number ||
                        c.journals.find((j) => j.id === m.sourceId)?.memo ||
                        { opening: "Inventario inicial", adjustment: "Ajuste", reverse: "Reverso" }[
                          m.reason
                        ] ||
                        "Movimiento",
                    ),
                    qty(m.qty),
                    usd(m.value ?? m.cost),
                  ]),
                  "No hay movimientos de inventario.",
                )),
        )
      );
    }
    case "bank": {
      const section = ["payments", "reconciliation"].includes(tab) ? tab : "bankJournal";
      const accounts = r.trialBalance.filter((a) => ["1.1.01", "1.1.02"].includes(a.code) || a.cashAccount);
      return (
        title(
          pages[page],
          "Tesorería",
          btn("Cuentas corrientes", "treasury", "bank") +
            btn("Cheques", "adjustments", "bank") +
            ops("Asiento de caja o banco", "form", "journal") +
            add("Conciliar cuenta", "form", "reconcile"),
        ) +
        blockMetrics(accounts.map((a) => [a.name, usd(a.balance)])) +
        tabs(
          [
            ["bankJournal", "Movimientos"],
            ["payments", "Cobros y pagos"],
            ["reconciliation", "Conciliaciones"],
          ],
          section,
        ) +
        panel(
          "",
          search("Buscar fecha, concepto o referencia") +
            (section === "payments"
              ? paymentsTable(c, c.payments)
              : section === "reconciliation"
                ? table(
                    ["Fecha de corte", "Cuenta", "#Saldo del estado"],
                    sortDate(c.reconciliations || []).map((x) => [
                      humanDate(x.date),
                      h(accountName(c, x.account)),
                      usd(x.statementBalance),
                    ]),
                    "No hay conciliaciones.",
                  )
                : journalTable(
                    c,
                    c.journals.filter((j) => j.lines.some((l) => accounts.some((a) => a.code === l.account))),
                  )),
        )
      );
    }
    case "journal": {
      const section = tab === "accounts" ? tab : "entries";
      return (
        title(
          pages[page],
          "Contabilidad",
          btn("Operaciones contables","treasury","journal") + add(
            section === "entries" ? "Nuevo asiento" : "Nueva cuenta",
            "form",
            section === "entries" ? "journal" : "account",
          ),
        ) +
        tabs(
          [
            ["entries", "Libro diario"],
            ["accounts", "Plan de cuentas"],
          ],
          section,
        ) +
        panel(
          "",
          search("Buscar en " + (section === "entries" ? "asientos" : "cuentas")) +
            (section === "entries"
              ? journalTable(c, c.journals)
              : table(
                  ["Código", "Cuenta", "Naturaleza"],
                  [...accountList(c),...(c.accountGroups||[]).map(a=>({...a,group:true}))].sort((a,b)=>a.code.localeCompare(b.code,"es",{numeric:true})).map((a) => [
                    h(a.code),
                    a.group ? "<strong>"+h(a.name)+"</strong>" : btn(a.name, "ledger", a.code, "cell-link"),
                    h(accountTypes[a.type]),
                  ]),
                )),
        )
      );
    }
    case "reports": {
      const selected = reportTabs.some(([key]) => key === tab) ? tab : "trial",
        reportTitle = reportTabs.find(([key]) => key === selected)[1];
      const { head, rows } = reportData(c, r, selected, ledger, asOf);
      const byPeriod = selected !== "financial";
      const changes =
        '<div class="toolbar">' +
        (byPeriod
          ? '<label>Desde<input type="date" id="reportFrom" value="' +
            h(fromDate) +
            '" max="' +
            h(asOf) +
            '"></label>'
          : "") +
        "<label>" +
        (byPeriod ? "Hasta" : "Al cierre del") +
        '<input type="date" id="reportDate" min="' +
        h(byPeriod ? fromDate : "") +
        '" value="' +
        h(asOf) +
        '" required></label>' +
        (selected === "ledger"
          ? '<label>Cuenta<select id="ledgerAccount">' +
            c.accounts
              .map((a) => opt(a.code, a.code + " · " + a.name, ledger || c.accounts[0]?.code))
              .join("") +
            "</select></label>"
          : "") +
        "</div>";
      return (
        title(
          pages[page],
          "Contabilidad",
          (selected === "tax" ? btn("Preparar ATS", "ats") : "") +
            btn("Exportar CSV", "csv") + btn("Excel (.xlsx)","report-xlsx") + btn("Word (.docx)","report-docx") +
            btn("Imprimir", "print"),
        ) +
        tabs(reportTabs, selected) +
        panel(
          reportTitle,
          '<p class="print-report">' +
            h(companyLabel) +
            " · " +
            h(byPeriod && fromDate ? humanDate(fromDate) + " — " : "Al ") +
            h(humanDate(asOf)) +
            "</p>" +
            changes +
            table(
              head,
              rows.map((row) => row.map((v, i) => (head[i].startsWith("#") ? usd(v) : h(v)))),
              "No se registran movimientos en esta cuenta.",
            ),
        )
      );
    }
    case "directory": {
      return (
        title(pages[page], "Administración", btn("Reporte de contactos","commerce-report","directory") + add("Nuevo contacto", "form", "contact")) +
        panel(
          "Clientes y proveedores",
          search("Buscar nombre o identificación") +
            table(
              ["Nombre o razón social", "Identificación", "Relación","Código","Grupo"],
              c.contacts.map((x) => [
                btn(x.name+(x.archived ? " · Archivado" : ""), "contact-detail", x.id, "cell-link"),
                h(x.taxId) || "—",
                h(contactTypes[x.kind] || x.kind),h(x.code),h(x.category),
              ]),
              "No hay clientes ni proveedores registrados.",
            ),
        )
      );
    }
    case "settings": {
      const p = c.profile || {};
      return (
        namespace("Administración") + '<div class="actions">' + btn("Utilitarios de la empresa","treasury","settings") + ops("Importar catálogo de Mónica","catalog-import") + '</div>' +
        panel(
          "Datos de la empresa",
          '<div class="panel-body">' +
            info([
              ["Razón social", p.name || companyLabel],
              ["RUC", p.taxId],
              ["Dirección", p.address],
              ["Correo", p.email],
              ["Teléfono", p.phone],
              ["Moneda", "USD"],
            ]) +
            "</div>",
          ops("Editar empresa", "form", "profile") + ops("Logotipo", "company-logo"),
        ) +
        panel(
          "Período contable",
          '<div class="panel-body">' +
            info([["Último cierre", humanDate(c.closedThrough || c.closedUntil || c.closedDate)]]) +
            "</div>",
          '<div class="actions">' +
            ops("Cerrar período", "form", "closePeriod") +
            ops("Cierre anual", "form", "closeYear") +
            "</div>",
        ) +
        (state.offlineEnabled
          ? panel(
              "Acceso en este dispositivo",
              '<div class="panel-body">Esta cuenta tiene una copia cifrada disponible sin conexión.</div>',
              btn("Retirar acceso sin conexión", "forget-review"),
            )
          : "")
      );
    }
    default:
      return "";
  }
}
export function reportData(c, r, tab, ledger, asOf) {
  if (tab === "ledger") {
    const code = ledger || c.accounts[0]?.code,
      a = c.accounts.find((x) => x.code === code);
    const sign = ["asset", "expense"].includes(a?.type) ? 1 : -1;
    const rows = (r.ledgers[code] || []).map((l) => [
      humanDate(l.date),
      l.memo,
      l.debit,
      l.credit,
      sign * l.balance,
    ]);
    return { head: ["Fecha", "Concepto", "#Debe", "#Haber", "#Saldo"], rows };
  }
  if (tab === "tax") {
    const output = r.trialBalance.find((a) => a.code === "2.1.02")?.balance || 0;
    const input = r.trialBalance.find((a) => a.code === "1.1.05")?.balance || 0;
    return {
      head: ["Concepto", "#Valor"],
      rows: [
        ["Movimiento neto de IVA en ventas", output],
        ["Movimiento neto de IVA en compras", input],
        ["Diferencia del período", output - input],
      ],
    };
  }
  if (tab === "financial" || tab === "income") {
    const filter = tab === "income" ? ["income", "expense"] : ["asset", "liability", "equity"],
      rows = (tab === "income" ? r.incomeAccounts || r.trialBalance : r.trialBalance)
        .filter((a) => filter.includes(a.type))
        .map((a) => [accountTypes[a.type], a.code + " · " + a.name, a.balance]);
    if (tab === "income") rows.push(["Resultado", "Ingresos menos gastos", r.profit]);
    else
      rows.push(
        ["Resultado por transferir", "", r.openProfit ?? r.profit],
        ["Total activo", "", r.assets],
        ["Total pasivo", "", r.liabilities],
        ["Total patrimonio con resultado", "", r.equity],
      );
    return { head: ["Grupo", "Cuenta", "#Saldo"], rows };
  }
  const rows = r.trialBalance.map((a) => [a.code, a.name, a.debit, a.credit, a.debtor, a.creditor]);
  const totals = r.trialBalance.reduce(
    (acc, a) => acc.map((v, i) => v + Math.round(100 * a[["debit", "credit", "debtor", "creditor"][i]])),
    [0, 0, 0, 0],
  );
  rows.push(["", "Totales", ...totals.map((n) => n / 100)]);
  return { head: ["Código", "Cuenta", "#Debe", "#Haber", "#S. deudor", "#S. acreedor"], rows };
}
