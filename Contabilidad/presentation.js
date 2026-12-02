export const h = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );
const currency = new Intl.NumberFormat("es-EC", {
  style: "currency",
  currency: "USD",
  currencyDisplay: "narrowSymbol",
});
export const usd = (value) => currency.format(Number(value) || 0);
export const qty = (value) =>
  new Intl.NumberFormat("es-EC", { maximumFractionDigits: 6 }).format(Number(value) || 0);
export const day = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Guayaquil",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const humanDate = (value) =>
  value && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? new Intl.DateTimeFormat("es-EC", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(value.slice(0, 10) + "T12:00:00Z"))
    : "—";
export const btn = (label, action, id = "", kind = "secondary") =>
  '<button type="button" class="' +
  kind +
  '" data-action="' +
  h(action) +
  '" data-id="' +
  h(id) +
  '">' +
  h(label) +
  "</button>";
export const title = (name, category, actions = "") =>
  '<div class="page-head"><div><p class="kicker">' +
  h(category) +
  "</p><h1>" +
  h(name) +
  '</h1></div><div class="actions">' +
  actions +
  "</div></div>";
export const panel = (heading, content, actions = "") =>
  '<section class="panel">' +
  (heading ? '<div class="panel-head"><h2>' + h(heading) + "</h2>" + actions + "</div>" : "") +
  content +
  "</section>";
export const table = (heads, rows, empty = "Sin registros para mostrar.") =>
  rows.length
    ? '<div class="table-wrap"><table><thead><tr>' +
      heads
        .map(
          (x) =>
            '<th scope="col" class="' +
            (x.startsWith("#") ? "num" : "") +
            '">' +
            h(x.replace(/^#/, "")) +
            "</th>",
        )
        .join("") +
      "</tr></thead><tbody>" +
      rows
        .map(
          (row) =>
            "<tr>" +
            row
              .map((v, i) => '<td class="' + (heads[i]?.startsWith("#") ? "num" : "") + '">' + v + "</td>")
              .join("") +
            "</tr>",
        )
        .join("") +
      "</tbody></table></div>"
    : '<div class="empty">' + h(empty) + "</div>";
export const info = (entries) =>
  '<dl class="details">' +
  entries
    .map(([key, value]) => "<div><dt>" + h(key) + "</dt><dd>" + h(value || "—") + "</dd></div>")
    .join("") +
  "</dl>";
export const opt = (v, label, selected) =>
  '<option value="' +
  h(v) +
  '"' +
  (String(v) === String(selected) ? " selected" : "") +
  ">" +
  h(label) +
  "</option>";
export const accountTypes = {
  asset: "Activo",
  liability: "Pasivo",
  equity: "Patrimonio",
  income: "Ingreso",
  expense: "Gasto",
};
export const contactTypes = { customer: "Cliente", supplier: "Proveedor", both: "Cliente y proveedor" };
export const docTypes = {
  sale: "Factura de venta",
  purchase: "Factura de compra",
  quote: "Proforma",
  request: "Cotización a proveedor",
  order: "Orden de compra",
};
export const statusName = (d) => {
  if (d.status === "reversed" || d.status === "void" || d.status === "cancelled" || d.reversedBy)
    return "Anulado";
  if (d.status === "receiving") return "Recepción parcial";
  if (d.status === "converted" || d.convertedTo) return "Convertido";
  if (["quote","request","order"].includes(d.type)) return "Abierto";
  return Number(d.balance) === 0
    ? "Liquidado"
    : Number(d.balance) < Number(d.total)
      ? "Parcial"
      : "Pendiente";
};
export const tag = (d) => {
  const s = statusName(d);
  return (
    '<span class="tag ' +
    (s === "Liquidado" ? "good" : s === "Pendiente" || s === "Parcial" ? "pending" : "") +
    '">' +
    h(s) +
    "</span>"
  );
};
export const contactName = (company, id) => company.contacts.find((c) => c.id === id)?.name || "—";
export const accountName = (company, code) => company.accounts.find((c) => c.code === code)?.name || "";
export const itemName = (company, id) => company.items.find((c) => c.id === id)?.name || "—";
export const CSV = (name, rows) => {
  const safe = (v) => {
    const s = String(v ?? "");
    return '"' + (/^[=+@\-\t\r]/.test(s) && typeof v !== "number" ? "'" : "") + s.replaceAll('"', '""') + '"';
  };
  download(
    name + ".csv",
    "\ufeff" + rows.map((r) => r.map(safe).join(";")).join("\r\n"),
    "text/csv;charset=utf-8",
  );
};
export function download(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
