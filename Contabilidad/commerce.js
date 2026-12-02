import { applyCommand, itemPrice, remainingOrderLines, reports } from "./engine.js";
import { h, usd, qty, humanDate, day, opt, table, CSV, contactName } from "./presentation.js";
import { formatButtons, connectFormats } from "./report-export.js";
import { addLine } from "./forms.js";

const reportKinds = {
  sale: {documents:"Detalle de facturación",party:"Ventas por cliente",seller:"Ventas por vendedor",products:"Ventas por artículo",tax:"Ventas por tarifa de IVA",voids:"Facturas anuladas",quote:"Listado de proformas"},
  purchase: {documents:"Detalle de compras",party:"Compras por proveedor",products:"Compras por artículo",tax:"Compras por tarifa de IVA",voids:"Compras anuladas",order:"Listado de órdenes",request:"Cotizaciones a proveedor"},
  inventory: {stock:"Existencias valorizadas",minimum:"Productos para reponer",prices:"Lista de precios",expiry:"Caducidades",movements:"Kárdex por producto"},
  directory: {all:"Todos los contactos",customer:"Clientes",supplier:"Proveedores"}
};
const money = n => Math.round(Number(n)*100);
const round = n => Math.round(n*1e6)/1e6;
const input = (name,label,attrs="") => '<label>'+h(label)+'<input name="'+name+'" '+attrs+'></label>';
const select = (name,label,options) => '<label>'+h(label)+'<select name="'+name+'">'+options+'</select></label>';
const options = (pairs,selected) => pairs.map(([v,l])=>opt(v,l,selected)).join("");
const date = (name,label,v=day()) => input(name,label,'type="date" value="'+h(v)+'"');
const range = (date,p) => (!p.from||date>=p.from) && (!p.to||date<=p.to);
const byText = (a,b) => String(a[0]).localeCompare(String(b[0]),"es",{numeric:true});

export function commercialReport(company,area,p) {
  const type=p.report, text=(p.query||"").trim().toLocaleLowerCase("es");
  const matches=parts=>!text||parts.join(" ").toLocaleLowerCase("es").includes(text);
  function make(head,rows,currency=[],quantities=[]) {return {head,rows,currency,quantities};}
  if(area==="directory") {
    const rows=company.contacts.filter(x=>(type==="all"||x.kind==="both"||x.kind===type) && matches([x.name,x.code,x.taxId,x.category,x.seller])).map(x=>
      [x.name,x.code,x.taxId,x.category,x.address,x.phone,x.email,x.seller,x.terms,x.archived?"Archivado":"Activo"]).sort(byText);
    return make(["Contacto","Código","Identificación","Grupo","Dirección","Teléfono","Correo","Vendedor","Condiciones","Estado"],rows);
  }
  if(area==="inventory") {
    const stock=reports(company,p.to||day()).inventory, items=company.items.filter(x=>matches([x.name,x.sku,x.category,contactName(company,x.supplierId)]));
    const ids=new Set(items.map(x=>x.id));
    if(type==="movements") {
      const rows=company.movements.filter(m=>ids.has(m.itemId)&&range(m.date,p)).map(m=>{
        const item=items.find(i=>i.id===m.itemId),doc=company.documents.find(d=>d.id===m.sourceId),entry=company.journals.find(j=>j.id===m.sourceId);
        return [m.date,item.sku,item.name,doc?.number||entry?.memo||m.reason,m.qty,m.value,m.onHand,m.stockValue];
      }).sort(byText);
      return make(["Fecha","Código","Artículo","Referencia","#Movimiento","#Costo","#Saldo unidades","#Saldo valor"],rows,[5,7],[4,6]);
    }
    if(type==="prices") return make(["Código","Descripción","Categoría","#Precio 1","#Precio 2","#Precio 3","#Precio 4","#IVA (%)"],items.filter(x=>!x.archived).map(x=>[x.sku,x.name,x.category,...[1,2,3,4].map(i=>itemPrice(x,i)),x.taxRate]).sort(byText),[],[3,4,5,6,7]);
    if(type==="expiry") return make(["Caducidad","Código","Descripción","#Existencias"],items.filter(x=>x.expires && range(x.expires,p)).map(x=>[x.expires,x.sku,x.name,stock.find(v=>v.itemId===x.id)?.qty||0]).sort(byText),[],[3]);
    const rows=items.filter(x=>x.kind==="stock").flatMap(x=>{
      const s=stock.find(r=>r.itemId===x.id);
      if(type==="minimum" && (x.archived||!x.minimum||s.qty>x.minimum)) return [];
      return [[x.sku,x.name,x.category,x.supplierId?contactName(company,x.supplierId):"",s.qty,x.minimum||0,s.averageCost,s.value]];
    }).sort(byText);
    return make(["Código","Producto","Categoría","Proveedor","#Existencias","#Mínimo","#Costo promedio","#Valor"],rows,[7],[4,5,6]);
  }
  const docs=company.documents.filter(d=>!d.auxiliary && (!p.contactId || d.contactId===p.contactId) && matches([d.number,d.contactName,d.seller,...d.lines.map(l=>l.sku+" "+l.name)]));
  if(["quote","order","request","voids"].includes(type)) {
    const rows=docs.filter(d=>type==="voids"? d.type===area && d.status==="void" && range(d.reversedOn||d.voidDate||d.date,p):d.type===type && range(d.date,p)).map(d=>
      [type==="voids"?(d.reversedOn||d.voidDate||d.date):d.date,d.number,d.contactName,d.seller,d.total,
        ({open:"Abierto",converted:"Convertido",receiving:"Recepción parcial",void:"Anulado"})[d.status]||d.status]).sort(byText);
    return make(["Fecha","Documento","Tercero","Vendedor","#Total","Estado"],rows,[4]);
  }
  const rows=[], groups=new Map();
  // Use posting dates for invoices, returns and reversals, including corrections made in a later period.
  for(const d of docs.filter(d=>d.type===area)) {
    const notes=(company.creditNotes||[]).filter(n=>n.documentId===d.id);
    const events=[{date:d.date,number:d.number,sign:1,lines:d.lines}];
    if(d.status==="void") events.push({date:d.reversedOn||d.voidDate,number:d.number,sign:-1,lines:d.lines});
    for(const n of notes) {
      const lines=n.lines.map(l=>({...d.lines[l.lineIndex],...l}));
      events.push({date:n.date,number:n.number,sign:-1,lines});
      if(n.reversedOn) events.push({date:n.reversedOn,number:n.number,sign:1,lines});
    }
    for(const e of events.filter(e=>e.date&&range(e.date,p))) {
      const amounts=[0,0,0];
      for(const l of e.lines) {
        const net=[l.base,l.tax,l.total].map(n=>money(n)*e.sign);
        net.forEach((n,i)=>amounts[i]+=n);
        const key=({party:d.contactId,seller:d.seller||"Sin vendedor",products:l.itemId,tax:String(l.taxRate)})[type];
        if(key!==undefined) {
          const label=({party:d.contactName,seller:d.seller||"Sin vendedor",products:l.sku+" · "+l.name,tax:qty(l.taxRate)+" %"})[type];
          const g=groups.get(key)||{label,units:0,net:[0,0,0]};
          g.units=round(g.units+e.sign*l.qty);
          net.forEach((n,i)=>g.net[i]+=n);groups.set(key,g);
        }
      }
      rows.push([e.date,e.number,d.contactName,d.seller,...amounts.map(n=>n/100)]);
    }
  }
  if(type==="documents") return make(["Fecha","Documento","Tercero","Vendedor","#Subtotal","#IVA","#Total"],rows.sort(byText),[4,5,6]);
  return make([({party:"Tercero",seller:"Vendedor",products:"Artículo",tax:"Tarifa de IVA"})[type],"#Cantidad","#Subtotal","#IVA","#Total"],
    [...groups.values()].map(g=>[g.label,g.units,...g.net.map(n=>n/100)]).sort(byText),[2,3,4],[1]);
}

export function parseItemRows(text,company,level=1) {
  const rows=[], lines=text.trim().replace(/^\uFEFF/,"").split(/\r?\n/);
  if(lines.length>251) throw Error("Importe hasta 250 líneas por operación.");
  const delimiter=lines[0].includes("\t")?"\t":lines[0].includes(";")?";":",";
  for(const [index,line] of lines.entries()) {
    if(!line.trim())continue;
    let cells=[],field="",quoted=false;
    for(let i=0;i<line.length;i++) {
      const char=line[i];
      if(char==='"') {if(quoted && line[i+1]==='"'){field+='"';i++;} else quoted=!quoted;}
      else if(char===delimiter && !quoted){cells.push(field.trim());field="";}else field+=char;
    }
    cells.push(field.trim());
    if(quoted || cells.length<2 || cells.length>5) throw Error("Revise las columnas de la fila "+(index+1)+".");
    if(index===0 && /^(c[oó]digo|sku)$/i.test(cells[0]) && /^cantidad$/i.test(cells[1])) continue;
    const item=company.items.find(x=>!x.archived&&x.sku.toUpperCase()===cells[0].toUpperCase());
    if(!item) throw Error("Código desconocido en la fila "+(index+1)+": "+cells[0]);
    const fields=cells.slice(1).map(v=>delimiter===","?v:v.replace(",","."));
    const [units,price,discount,tax]=fields;
    if(!units||fields.some(v=>v&&!/^\d+(\.\d+)?$/.test(v))||Number(units)<=0)throw Error("Importe o cantidad inválidos en la fila "+(index+1)+".");
    rows.push({itemId:item.id,qty:units,price:price||itemPrice(item,level),discount:discount||0,taxRate:tax||item.taxRate});
  }
  if(!rows.length)throw Error("No se encontraron líneas.");
  if(rows.length>250)throw Error("Importe hasta 250 líneas por operación.");
  return rows;
}

async function spreadsheetText(file) {
  if(file.size>2*1024*1024) throw Error("El libro debe tener menos de 2 MB.");
  const data=await file.arrayBuffer();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL("./workbook-import.js",import.meta.url));
    const finish=(error,text)=>{clearTimeout(timer);worker.terminate();if(error)reject(Error(error));else resolve(text);};
    const timer=setTimeout(()=>finish("El libro tardó demasiado en abrirse."),10000);
    worker.onmessage=({data})=>finish(data.error,data.text);
    worker.onerror=()=>finish("No se pudo abrir el libro.");
    worker.postMessage(data,[data]);
  });
}

export function openCommerce({action,id,company,readOnly,save,refresh,form:origin}) {
  if(action!=="commerce-report" && readOnly)return;
  const dialog=document.createElement("dialog");
  dialog.className="commerce-dialog";
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  const doc=company.documents.find(x=>x.id===id);
  const kind=action.slice(9);
  const titles={batch:"Facturas en lote",receive:"Recepción de mercadería",cancel:"Anular documento",contact:"Archivo de contacto",item:"Archivo de artículo",report:"Reportes comerciales"};
  dialog.innerHTML='<div class="dialog-head"><h2>'+h(titles[kind]||"Importar líneas")+'</h2><button type="button" class="text-btn" data-exit>Cerrar</button></div><div class="dialog-body"></div>';
  dialog.setAttribute("aria-label",titles[kind]||"Importar líneas");
  dialog.querySelector("[data-exit]").onclick=()=>dialog.close();
  const body=dialog.querySelector(".dialog-body");
  const available=company.contacts.filter(x=>!x.archived && x.kind!=="supplier");
  let fields="",label="Guardar",command,submitData;
  if(kind==="report") {
    const selectedReport=id==="estimados"?"quote":undefined;
    if(selectedReport) id="sale";
    const kinds=reportKinds[id], showDates=id!=="directory";
    const showParty=id==="sale"||id==="purchase";
    body.innerHTML='<form class="form-grid no-print">'+select("report","Reporte",options(Object.entries(kinds), selectedReport))+
      (showDates?date("from","Desde","")+date("to","Hasta",day()):"")+
      (showParty?select("contactId",id==="sale"?"Cliente":"Proveedor",opt("","Todos")+company.contacts.map(x=>opt(x.id,x.name)).join("")):"")+
      input("query","Buscar",'type="search"')+'</form><div data-result></div><div class="dialog-actions no-print"><button type="button" class="secondary" data-csv>Exportar CSV</button>'+formatButtons+'<button type="button" class="secondary" data-print>Imprimir</button></div>';
    const form=body.querySelector("form"),result=body.querySelector("[data-result]");
    let report, downloadModel;
    const render=()=>{
      const p=Object.fromEntries(new FormData(form));
      if(p.from&&p.to&&p.to<p.from){result.textContent="Revise el intervalo.";report=null;downloadModel=null;return;}
      report=commercialReport(company,id,p);
      const metadata=[["Empresa", company.profile.name],["Desde",p.from],["Hasta",p.to],["Tercero",p.contactId?contactName(company,p.contactId):""],["Búsqueda",p.query]].filter(r=>r[1]);
      downloadModel={title:kinds[p.report],filename:"reporte-"+p.report,meta:metadata,tables:[report]};
      const caption=[company.profile?.name,kinds[p.report],p.from,p.to].filter(Boolean).join(" · ");
      result.innerHTML='<h3>'+h(caption)+'</h3>'+table(report.head,report.rows.map(row=>row.map((v,i)=>report.currency.includes(i)?usd(v):report.quantities.includes(i)?qty(v):h(v))));
    };
    form.oninput=render;form.onsubmit=e=>e.preventDefault();render();
    body.querySelector("[data-print]").onclick=()=>window.print();
    body.querySelector("[data-csv]").onclick=()=>report&&CSV("reporte-"+form.elements.report.value,[report.head.map(k=>k.replace(/^#/,"")),...report.rows]);
    connectFormats(body,()=>downloadModel);
    dialog.showModal();return;
  }
  if(kind==="batch") {
    const templates=company.documents.filter(d=>d.type==="quote" && d.status!=="void");
    const last=company.invoiceBatches?.at(-1);
    if(!templates.length||!available.length) {body.textContent="Registre una proforma y los clientes que desea facturar.";dialog.showModal();return;}
    const template=select("quoteId","Proforma",options(templates.map(d=>[d.id,d.number+" · "+d.contactName+" · "+usd(d.total)]),last?.quoteId));
    fields='<div class="form-grid">'+template+input("firstNumber","Primer número de factura",'required maxlength="70"')+date("date","Emisión")+date("dueDate","Vencimiento","")+'</div><h3>Grupo de clientes</h3>'+
      available.map(c=>'<label class="check-row"><input type="checkbox" name="contacts" value="'+h(c.id)+'" '+(last?.contacts.includes(c.id)?"checked":"")+'>'+h(c.name)+'</label>').join("");
    command="batchSales";label="Emitir facturas del lote";submitData=f=>({...Object.fromEntries(new FormData(f)),contacts:new FormData(f).getAll("contacts")});
  } else if(kind==="receive") {
    const lines=remainingOrderLines(company,doc).filter(x=>x.remaining>0);
    fields='<h3>'+h(doc.number)+' · '+h(doc.contactName)+'</h3><div class="form-grid">'+input("number","Número de factura del proveedor",'required maxlength="70"')+date("date","Recepción")+date("dueDate","Vencimiento","")+'</div>'+
      table(["Artículo","#Pedido","#Recibido","#Pendiente","Cantidad recibida","Precio unitario"],lines.map(l=>[
        h(l.sku+" · "+l.name),qty(l.qty),qty(l.received),qty(l.remaining),
        '<input aria-label="Cantidad recibida '+h(l.sku)+'" type="number" data-idx="'+l.index+'" min="0" max="'+l.remaining+'" step=".000001" value="'+l.remaining+'">',
        '<input aria-label="Precio de recepción '+h(l.sku)+'" type="number" data-price="'+l.index+'" min="0" step=".000001" value="'+l.price+'">'
      ]));
    command="receiveOrder";label="Registrar recepción y compra";
    submitData=f=>({...Object.fromEntries(new FormData(f)),documentId:id,lines:[...f.querySelectorAll("[data-idx]")].filter(e=>Number(e.value)>0).map(e=>({index:Number(e.dataset.idx),qty:e.value,price:f.querySelector('[data-price="'+e.dataset.idx+'"]').value}))});
  } else if(kind==="cancel"){
    command="cancelDraft";fields='<p>'+h(doc.number)+'</p>'+date("date","Fecha")+input("reason","Motivo",'required maxlength="450"');label="Anular documento";
    submitData=f=>({...Object.fromEntries(new FormData(f)),documentId:id});
  } else if(kind==="item"||kind==="contact") {
    const master=(kind==="item"?company.items:company.contacts).find(x=>x.id===id);
    command="archiveMaster"; label=master.archived?"Reactivar":"Archivar";
    fields='<p>'+h(master.name)+'</p>';submitData=()=>({kind,recordId:id,archived:!master.archived});
  } else {
    label="Agregar al documento";
    fields='<p>Copie las columnas o cargue un archivo Excel, CSV o TXT. En Excel se utiliza la primera hoja. Use el código y la cantidad. Puede incluir precio, descuento e IVA, en ese orden.</p><label>Archivo<input type="file" accept=".xlsx,.xls,.csv,.tsv,.txt" data-file></label><label>Líneas<textarea name="text" required rows="7" placeholder="Código&#9;Cantidad&#9;Precio&#9;Descuento&#9;IVA"></textarea></label>';
  }
  body.innerHTML='<form>'+fields+'<p role="alert"></p><div class="dialog-actions"><button class="primary">'+h(label)+'</button></div></form>';
  const form=body.querySelector("form"),error=form.querySelector("[role=alert]"),button=form.querySelector("button");
  const file=form.querySelector("[data-file]");
  if(file) file.onchange=async()=>{
    const f=file.files[0];if(!f)return;
    button.disabled=true;file.disabled=true;form.elements.text.value="";error.textContent="";
    try{
      if(/\.xlsx?$/i.test(f.name))form.elements.text.value=await spreadsheetText(f);
      else {if(f.size>512000)throw Error("El archivo supera los 500 KB.");form.elements.text.value=await f.text();}
    }catch(e){error.textContent=e.message;}
    finally{button.disabled=false;file.disabled=false;}
  };
  let previous="",commandId;
  form.onsubmit=async e=>{
    e.preventDefault();if(button.disabled)return;
    button.disabled=true;error.textContent="";
    try{
      if(action==="import-lines") {
        const rows=parseItemRows(form.elements.text.value,company,origin.elements.priceLevel?.value||1);
        for(const el of origin.querySelectorAll(".line-block")) if(!el.querySelector('[name="itemId"]').value)el.remove();
        if(origin.querySelectorAll(".line-block").length + rows.length>250) throw Error("El documento admite hasta 250 líneas.");
        for(const row of rows)addLine(origin,company,row);
      } else {
        const data=submitData(form),signature=JSON.stringify(data);
        if(signature!==previous){commandId=crypto.randomUUID();previous=signature;}
        const cmd={type:command,id:commandId,data};
        applyCommand(company,cmd);
        await save(cmd);
      }
      dialog.close();refresh();
    }catch(err){error.textContent=err.message;}finally{button.disabled=false;}
  };
  dialog.showModal();
}
