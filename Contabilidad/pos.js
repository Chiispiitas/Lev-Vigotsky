import { applyCommand, tillBalance } from "./engine.js";
import { h, usd, day, humanDate, opt, table } from "./presentation.js";

export function openPos({ company, save }) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Punto de venta");
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  let previousReceipt = null,
    saving = false,
    commandId,
    fingerprint;
  const till = () => company.tills?.find((t) => t.status === "open");
  function render() {
    const open = till();
    const history = (company.tills || [])
      .filter((t) => t.status === "closed")
      .slice(-6)
      .reverse();
    const summary = history.length
      ? "<h3>Cierres recientes</h3>" +
        table(
          ["Fecha", "#Apertura", "#Esperado", "#Contado", "#Diferencia"],
          history.map((t) => [
            h(humanDate(t.closedOn || t.date)),
            usd(t.opening),
            usd(t.expected),
            usd(t.counted),
            usd(t.variance),
          ]),
        )
      : "";
    let content;
    if (!open)
      content =
        '<h3>Apertura de caja</h3><form data-kind="openTill"><div class="form-grid"><label>Fecha<input name="date" type="date" required value="' +
        day() +
        '"></label><label>Efectivo inicial contado<input name="opening" type="number" min="0" step=".01" required></label></div><p class="actions"><button class="primary">Abrir caja</button></p></form>';
    else {
      const clients = company.contacts.filter((c) => c.kind !== "supplier");
      const setup = !clients.length || !company.items.length;
      let n = company.documents.length + 1;
      while (
        company.documents.some(
          (d) => d.number === "PV-" + String(n).padStart(8, "0"),
        )
      )
        n++;
      const sale = setup
        ? "<p>Registre un cliente y un artículo en el catálogo para realizar una venta.</p>"
        : '<form data-kind="posSale"><div class="form-grid"><label>Cliente<select name="contactId">' +
          clients.map((c) => opt(c.id, c.name, "")).join("") +
          "</select></label>" +
          '<label>Documento<input name="number" maxlength="70" required value="PV-' +
          String(n).padStart(8, "0") +
          '"></label>' +
          '<label>Fecha<input type="date" name="date" min="' +
          open.date +
          '" required value="' +
          day() +
          '"></label></div>' +
          '<div data-cart></div><button type="button" class="secondary" data-add>Agregar artículo</button>' +
          '<div class="totals" aria-live="polite"><div><span>Total</span><strong data-total>—</strong></div><div><span>Cambio</span><strong data-change>—</strong></div></div>' +
          '<label>Efectivo recibido<input type="number" name="tendered" min=".01" step=".01" required></label><p class="actions"><button class="primary">Registrar venta y cobro</button></p></form>';
      content =
        "<p>Caja abierta el " +
        h(humanDate(open.date)) +
        " · Efectivo esperado <strong>" +
        usd(tillBalance(company, open)) +
        "</strong></p>" +
        sale +
        '<details><summary>Cierre de caja</summary><form data-kind="closeTill"><div class="form-grid"><label>Fecha de cierre<input type="date" name="date" min="' +
        open.date +
        '" required value="' +
        day() +
        '"></label>' +
        '<label>Efectivo contado<input type="number" name="counted" min="0" step=".01" required></label></div><p class="actions"><button class="secondary">Cerrar caja y registrar arqueo</button></p></form></details>';
    }
    dialog.innerHTML =
      '<div class="dialog-head"><h2>Punto de venta</h2><button type="button" class="secondary" data-exit>Salir</button></div><div class="dialog-body">' +
      (previousReceipt
        ? '<p role="status">' + h(previousReceipt) + "</p>"
        : "") +
      content +
      '<p role="alert"></p>' +
      summary +
      "</div>";
    dialog.querySelector("[data-exit]").onclick = () => dialog.close();
    const saleForm = dialog.querySelector('[data-kind="posSale"]');
    if (saleForm) {
      function add() {
        const row = document.createElement("div");
        row.className = "line-block form-grid";
        row.innerHTML =
          '<label>Artículo<select name="item">' +
          company.items
            .map((it) => opt(it.id, it.sku + " · " + it.name, ""))
            .join("") +
          '</select></label><label>Cantidad<input type="number" name="units" value="1" step=".000001" min=".000001" required></label><button type="button" class="text-btn">Quitar</button>';
        row.querySelector("button").onclick = () => {
          row.remove();
          calculate();
        };
        saleForm.querySelector("[data-cart]").append(row);
        calculate();
      }
      function calculate() {
        let total, change;
        try {
          const cmd = {
            type: "sale",
            id: "preview-" + crypto.randomUUID(),
            data: saleData(saleForm),
          };
          total = applyCommand(company, cmd).documents.at(-1).total;
          const tender = Number(saleForm.elements.tendered.value);
          if (tender >= total) change = tender - total;
        } catch {
          /* The submit action reports exact validation failures. */
        }
        saleForm.querySelector("[data-total]").textContent =
          total === undefined ? "—" : usd(total);
        saleForm.querySelector("[data-change]").textContent =
          change === undefined ? "—" : usd(change);
      }
      saleForm.querySelector("[data-add]").onclick = add;
      saleForm.oninput = calculate;
      add();
    }
    for (const form of dialog.querySelectorAll("form")) form.onsubmit = submit;
  }
  function saleData(form) {
    return {
      date: form.elements.date.value,
      number: form.elements.number.value,
      contactId: form.elements.contactId.value,
      lines: Array.from(form.querySelectorAll(".line-block"), (r) => ({
        itemId: r.querySelector("select").value,
        qty: r.querySelector("input").value,
      })),
    };
  }
  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget,
      type = form.dataset.kind;
    const data =
      type === "posSale"
        ? { sale: saleData(form), tendered: form.elements.tendered.value }
        : Object.fromEntries(new FormData(form));
    const signature = JSON.stringify([type, data]);
    if (signature !== fingerprint) {
      fingerprint = signature;
      commandId = crypto.randomUUID();
    }
    const cmd = { id: commandId, type, data };
    dialog.querySelector("[role=alert]").textContent = "";
    saving = true;
    for (const button of dialog.querySelectorAll("button"))
      button.disabled = true;
    try {
      const local = applyCommand(company, cmd);
      const result = await save(cmd);
      company = result?.company || local;
      if (type === "posSale") {
        const doc =
          company.documents.find((d) => d.id === cmd.id) ||
          company.documents.at(-1);
        previousReceipt =
          "Venta " +
          doc.number +
          " · Total " +
          usd(doc.total) +
          " · Cambio " +
          usd(doc.change);
      } else
        previousReceipt =
          type === "openTill" ? "Apertura registrada." : "Cierre registrado.";
      if (result?.pending) previousReceipt += " Pendiente de sincronizar.";
      fingerprint = null;
      render();
    } catch (e) {
      dialog.querySelector("[role=alert]").textContent = e.message;
    } finally {
      saving = false;
      for (const button of dialog.querySelectorAll("button"))
        button.disabled = false;
    }
  }
  render();
  dialog.showModal();
}
