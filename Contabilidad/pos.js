import { applyCommand, tillBalance, cashAccounts } from "./engine.js";
import { h, usd, day, humanDate, opt, table, qty } from "./presentation.js";

export function openPos({ company, save }) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Punto de venta");
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  let previousReceipt = null,
    lastSaleId, saving = false,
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
        '"></label><label>Cajero<input name="cashier" maxlength="100"></label><label>Efectivo inicial contado<input name="opening" type="number" min="0" step=".01" required></label></div><p class="actions"><button class="primary">Abrir caja</button></p></form>';
    else {
      const clients = company.contacts.filter((c) => c.kind !== "supplier" && !c.archived);
      const setup = !clients.length || !company.items.some(x=>!x.archived);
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
          '<label>Escanear código de artículo<input type="text" data-scan autocomplete="off" placeholder="Código + Enter"></label><div data-cart></div><button type="button" class="secondary" data-add>Agregar artículo</button>' +
          '<div class="totals" aria-live="polite"><div><span>Total</span><strong data-total>—</strong></div><div><span>Cambio</span><strong data-change>—</strong></div></div>' +
          '<div class="form-grid"><label>Medio de cobro<select name="method">'+Object.entries(methodNames).map(([k,v])=>opt(k,v)).join("")+'</select></label>' +
          '<label data-noncash hidden>Cuenta bancaria<select name="account">'+company.accounts.filter(a=>a.code===cashAccounts[1] || a.cashAccount && a.code!==cashAccounts[0]).map(a=>opt(a.code,a.code+" · "+a.name)).join("")+'</select></label>'+
          '<label data-noncash hidden>Referencia / número de cheque<input name="reference" maxlength="120"></label><label data-bank hidden>Banco emisor<input name="bank" maxlength="120"></label></div>'+
          '<label data-cash>Efectivo recibido<input type="number" name="tendered" min=".01" step=".01" required></label><p class="actions"><button class="primary">Registrar venta y cobro</button></p></form>';
      content =
        "<p>Caja abierta el " +
        h(humanDate(open.date)) +
        " · Efectivo esperado <strong>" +
        usd(tillBalance(company, open)) +
        "</strong></p>" +
        (open.cashier ? "<p>Cajero · "+h(open.cashier)+"</p>" : "") + sale +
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
      (lastSaleId ? '<button type="button" class="secondary" data-ticket>Ver ticket</button>' : '') + content +
      '<p role="alert"></p>' +
      summary +
      "</div>";
    dialog.querySelector("[data-exit]").onclick = () => dialog.close();
    const ticket=dialog.querySelector("[data-ticket]");
    if(ticket) ticket.onclick=()=>openRegisterPrint(company,lastSaleId);
    const saleForm = dialog.querySelector('[data-kind="posSale"]');
    if (saleForm) {
      function add(itemId="") {
        const row = document.createElement("div");
        row.className = "line-block form-grid";
        row.innerHTML =
          '<label>Artículo<select name="item">' +
          company.items.filter(it=>!it.archived)
            .map((it) => opt(it.id, it.sku + " · " + it.name, itemId))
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
          if (saleForm.elements.method.value !== "cash") change=0;
          else if (tender >= total) change = tender - total;
        } catch {
          /* The submit action reports exact validation failures. */
        }
        saleForm.querySelector("[data-total]").textContent =
          total === undefined ? "—" : usd(total);
        saleForm.querySelector("[data-change]").textContent =
          change === undefined ? "—" : usd(change);
      }
      saleForm.querySelector("[data-add]").onclick = () => {const first=saleForm.querySelector("[data-initial]");if(first)delete first.dataset.initial;add();};
      const scan=saleForm.querySelector("[data-scan]");
      scan.onkeydown=e=>{
        if(e.key!=="Enter")return;
        e.preventDefault();
        const item=company.items.find(it=>!it.archived && it.sku.toUpperCase()===scan.value.trim().toUpperCase());
        if(!item){dialog.querySelector("[role=alert]").textContent="Código de artículo desconocido.";return;}
        const first=saleForm.querySelector(".line-block[data-initial]");
        if(first) { first.querySelector("select").value=item.id;delete first.dataset.initial;
          scan.value="";dialog.querySelector("[role=alert]").textContent="";calculate();return; }
        const existing=[...saleForm.querySelectorAll(".line-block")].find(row=>row.querySelector("select").value===item.id);
        if(!existing) add(item.id);
        else {const units=existing.querySelector("input");units.value=Number(units.value||0)+1;}
        scan.value="";dialog.querySelector("[role=alert]").textContent="";calculate();
      };
      saleForm.elements.method.onchange=()=>{
        const method=saleForm.elements.method.value;
        saleForm.querySelector("[data-cash]").hidden=method!=="cash";
        saleForm.elements.tendered.required=method==="cash";
        for(const label of saleForm.querySelectorAll("[data-noncash]"))label.hidden=method==="cash";
        saleForm.elements.reference.required=method!=="cash";saleForm.elements.reference.maxLength=method==="cheque"?50:120;
        saleForm.querySelector("[data-bank]").hidden=method!=="cheque";saleForm.elements.bank.required=method==="cheque";calculate();
      };
      saleForm.oninput = calculate;
      add();
      const initial=saleForm.querySelector(".line-block");
      initial.dataset.initial="true";initial.addEventListener("input",()=>delete initial.dataset.initial);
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
        ? { sale: saleData(form), tendered: form.elements.tendered.value, method:form.elements.method.value, account:form.elements.account.value, reference:form.elements.reference.value, bank:form.elements.bank.value }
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
        lastSaleId=doc.id;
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

const methodNames={cash:"Efectivo",card:"Tarjeta",transfer:"Transferencia",cheque:"Cheque"};
export function openRegisterPrint(company,id,closing=false) {
  const dialog=document.createElement("dialog");
  const title=closing?"Cierre de caja":"Ticket de venta";
  dialog.setAttribute("aria-label",title);
  let content;
  if(closing) {
    const till=company.tills.find(t=>t.id===id);
    if(!till)return;
    const sales=company.documents.filter(d=>d.tillId===id);
    const rows=sales.map(d=>[h(d.number),h(methodNames[d.tenderMethod||"cash"]),h(d.status==="void"?"Anulada":"Registrada"),usd(d.total)]);
    content='<h3>'+h(humanDate(till.closedOn||till.date))+'</h3><p>'+h(till.cashier||"")+'</p>'+
      table(["Documento","Medio","Estado","#Total"],rows)+
      '<dl class="details">'+Object.entries({"Fondo inicial":till.opening,"Efectivo esperado":tillBalance(company,till),"Efectivo contado":till.counted,"Diferencia":till.variance}).filter(([,n])=>n!=null).map(([k,n])=>'<div><dt>'+h(k)+'</dt><dd>'+usd(n)+'</dd></div>').join("")+'</dl>';
  } else {
    const d=company.documents.find(x=>x.id===id && x.tillId);
    if(!d)return;
    const till=company.tills.find(t=>t.id===d.tillId);
    content='<p>'+h(d.number)+' · '+h(humanDate(d.date))+'</p><p>'+h(d.contactName)+'</p>'+
      (till?.cashier?'<p>Cajero · '+h(till.cashier)+'</p>':'')+
      table(["Artículo","#Cant.","#Total"],d.lines.map(l=>[h(l.name),qty(l.qty),usd(l.total)]))+
      '<dl class="details">'+Object.entries({"Subtotal":d.subtotal,"IVA":d.tax,"Total":d.total,[methodNames[d.tenderMethod||"cash"]]:d.tendered,"Cambio":d.change}).map(([k,n])=>'<div><dt>'+h(k)+'</dt><dd>'+usd(n)+'</dd></div>').join("")+'</dl>';
    if(d.status==="void")content+='<p>Anulado</p>';
  }
  dialog.className="register-print";
  const issuer=closing?company.profile:company.documents.find(d=>d.id===id).issuer||company.profile;
  dialog.innerHTML='<div class="dialog-head"><h2>'+title+'</h2><button type="button" class="text-btn" data-close>Cerrar</button></div><div class="dialog-body"><h3>'+h(issuer.name)+'</h3><p>'+h(issuer.taxId)+' '+h(issuer.address)+'</p>'+content+'</div><footer class="dialog-actions"><button type="button" class="primary" data-print>Imprimir</button></footer>';
  dialog.onclose=()=>dialog.remove();dialog.querySelector("[data-close]").onclick=()=>dialog.close();dialog.querySelector("[data-print]").onclick=()=>window.print();
  document.body.append(dialog);dialog.showModal();
}
