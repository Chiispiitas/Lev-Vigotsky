import { h, humanDate, usd } from "./presentation.js";
import { validCompanyLogo } from "./engine.js";
import { validKey } from "./sri-import.js";

const patterns = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112").split(" ");

// Code 128 C compresses pairs of digits. Switch to B for a terminal odd digit.
export function barcodeSvg(value) {
  if (typeof value !== "string" || !/^[ -~]{1,128}$/.test(value)) return "";
  const digits = /^\d{4,}$/.test(value);
  const words = [digits ? 105 : 104];
  let offset = 0;
  if (digits) {
    while (offset+1<value.length) { words.push(Number(value.slice(offset,offset+2)));offset+=2; }
    if (offset<value.length) words.push(100);
  }
  for (;offset<value.length;offset++) words.push(value.charCodeAt(offset)-32);
  words.push(words.reduce((s,w,i)=>s+w*(i||1),0)%103,106);
  let x=10, path="";
  for (const word of words) {
    [...patterns[word]].forEach((width,i) => {
      if (!(i%2)) path += "M"+x+" 0h"+width+"v40h-"+width+"z";
      x+=Number(width);
    });
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Código de barras '+h(value)+'" viewBox="0 0 '+(x+10)+' 40" preserveAspectRatio="none"><rect width="100%" height="100%" fill="white"/><path d="'+path+'" fill="black"/></svg>';
}

const num = n => Number(n).toFixed(2);
const decimal = n => String(Number(n));
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value||"") ? value.split("-").reverse().join("/") : String(value||"");
const payLabels = {"01":"Sin utilización del sistema financiero","15":"Compensación de deudas","16":"Tarjeta de débito",
  "17":"Dinero electrónico","18":"Tarjeta prepago","19":"Tarjeta de crédito","20":"Otros con utilización del sistema financiero","21":"Endoso de títulos"};
const xmlRoot = text => {
  if(typeof text!=="string" || text.length>3000000 || /<!DOCTYPE|<!ENTITY/i.test(text)) throw Error("XML no admitido.");
  const root = new DOMParser().parseFromString(text,"application/xml").documentElement;
  if(root.localName==="parsererror" || root.getElementsByTagName("parsererror").length) throw Error("No se pudo leer el XML.");
  return root;
};
const kids = (el,key) => Array.from(el?.children||[]).filter(n=>n.localName===key);
const child = (el,key) => kids(el,key)[0];
const val = (el,key) => child(el,key)?.textContent.trim()||"";
const pair = (label,value) => value!=="" && value!==undefined && value!==null ? '<div class="doc-pair"><dt>'+h(label)+'</dt><dd>'+h(value)+'</dd></div>' : "";
const need=(value,message)=>{if(!value)throw Error(message);return value;};

export function fiscalPrintData(source, preview=false) {
  const outer=xmlRoot(source);
  const authorized=!preview && outer.localName==="autorizacion" && val(outer,"estado")==="AUTORIZADO";
  if(!preview && !authorized) throw Error("Seleccione el XML de autorización de una factura con estado AUTORIZADO.");
  const invoice=authorized ? xmlRoot(val(outer,"comprobante")) : outer;
  need(invoice.localName==="factura","Se requiere una factura electrónica ecuatoriana.");
  const issuer=child(invoice,"infoTributaria"), info=child(invoice,"infoFactura");
  const key=val(issuer,"claveAcceso"), env=val(issuer,"ambiente"),authNum=val(outer,"numeroAutorizacion");
  need(validKey(key) && ["1","2"].includes(env) && key[23]===env && (!authorized || key===authNum),"La autorización y la clave de acceso deben coincidir.");
  const numDoc=["estab","ptoEmi","secuencial"].map(k=>val(issuer,k)).join("-");
  need(/^\d{3}-\d{3}-\d{9}$/.test(numDoc) && val(issuer,"codDoc")==="01" && key.slice(0,10)===val(info,"fechaEmision").replaceAll("/","")+"01" &&
    key.slice(10,23)===val(issuer,"ruc") && key.slice(24,39)===numDoc.replaceAll("-","") && key[47]===val(issuer,"tipoEmision"),"La numeración y la fecha de la factura deben coincidir con la clave.");
  need(!child(info,"comercioExterior") && !child(invoice,"reembolsos") && !child(invoice,"otrosRubrosTerceros") && !child(info,"totalSubsidio") && !child(invoice,"retenciones"),"Este formato admite facturas nacionales ordinarias. Utilice el RIDE del emisor para este tipo de factura.");
  const envLabel=env==="1"?"PRUEBAS":"PRODUCCIÓN";
  if(authorized) {
    need(val(outer,"ambiente").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase()===envLabel.normalize("NFD").replace(/[\u0300-\u036f]/g,""),"El ambiente del XML y el de su autorización difieren.");
    need(invoice.getElementsByTagNameNS("http://www.w3.org/2000/09/xmldsig#","Signature").length===1,"El comprobante autorizado debe contener su firma electrónica.");
  }
  const items=kids(child(invoice,"detalles"),"detalle").map(l=>({
    sku:val(l,"codigoPrincipal"),aux:val(l,"codigoAuxiliar"),name:val(l,"descripcion"),qty:val(l,"cantidad"),
    price:val(l,"precioUnitario"),discount:val(l,"descuento"),base:val(l,"precioTotalSinImpuesto"),
    extra:kids(child(l,"detallesAdicionales"),"detAdicional").map(a=>a.getAttribute("nombre")+" · "+a.getAttribute("valor")).join("; ")
  }));
  const taxes=kids(child(info,"totalConImpuestos"),"totalImpuesto");
  need(items.length && taxes.length && taxes.every(t=>val(t,"codigo")==="2"),"Solo se admiten facturas nacionales ordinarias con IVA.");
  const bases=[], levies=[];
  for(const t of taxes){
    const code=val(t,"codigoPorcentaje"), rate=val(t,"tarifa")||({"0":"0","2":"12","3":"14","4":"15","5":"5","10":"13"})[code];
    const label=code==="6"?"No objeto de IVA":code==="7"?"Exento de IVA":rate!==undefined?decimal(rate)+" %":"Tarifa "+code;
    bases.push(["Subtotal "+label,num(val(t,"baseImponible"))]);
    if(Number(val(t,"valor"))!==0) levies.push(["IVA "+label,num(val(t,"valor"))]);
  }
  const m={
    title:"Factura",classification:authorized?"RIDE":"Vista previa · Pendiente de autorización",
    number:numDoc,issuer:val(issuer,"razonSocial"),trade:val(issuer,"nombreComercial"),ruc:val(issuer,"ruc"),
    issuerRows:[["Dirección matriz",val(issuer,"dirMatriz")],["Dirección establecimiento",val(info,"dirEstablecimiento")],
      ["Obligado a llevar contabilidad",val(info,"obligadoContabilidad")],["Contribuyente especial",val(info,"contribuyenteEspecial")],
      ["Agente de retención",val(issuer,"agenteRetencion")],["Régimen",val(issuer,"contribuyenteRimpe")]],
    fiscalRows:[["Número de autorización",authorized?authNum:""],["Fecha y hora de autorización",authorized?formatAuthorizationDate(val(outer,"fechaAutorizacion")):""],
      ["Ambiente",envLabel],["Emisión",val(issuer,"tipoEmision")==="1"?"NORMAL":val(issuer,"tipoEmision")]],
    key, entity:"Comprador",buyer:val(info,"razonSocialComprador"),buyerRows:[["Identificación",val(info,"identificacionComprador")],["Dirección",val(info,"direccionComprador")],["Fecha de emisión",val(info,"fechaEmision")],["Guía de remisión",val(info,"guiaRemision")],["Placa",val(info,"placa")]],
    lines:items,totals:[...bases,["Subtotal sin impuestos",num(val(info,"totalSinImpuestos"))],["Total descuento",num(val(info,"totalDescuento"))],...levies,
      ...(Number(val(info,"propina"))?[["Propina",num(val(info,"propina"))]]:[])],total:num(val(info,"importeTotal")),
    notes:kids(child(invoice,"infoAdicional"),"campoAdicional").map(a=>[a.getAttribute("nombre"),a.textContent.trim()]),
    payments:kids(child(info,"pagos"),"pago").map(p=>[val(p,"formaPago")+" · "+(payLabels[val(p,"formaPago")]||""),num(val(p,"total")), [val(p,"plazo"),val(p,"unidadTiempo")].filter(Boolean).join(" ")]),
  };
  return m;
}
function formatAuthorizationDate(s) {
  const stamp=s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/);
  return stamp?stamp[3]+"/"+stamp[2]+"/"+stamp[1]+" "+stamp[4]:s;
}

export function commercialPrintData(company,d) {
  const title={sale:"Factura de venta",purchase:"Registro de compra",quote:"Proforma",order:"Orden de compra",request:"Cotización a proveedor"};
  const supplier=["purchase","order","request"].includes(d.type);
  return {commercialOptions:true,title:d.auxiliary?"Débito de cartera":(title[d.type]||"Documento comercial"),classification:d.status==="void"?"Anulado":(d.type==="sale"?"Registro contable":"Documento comercial"),
    number:d.number,issuer:d.issuer?.name||company.profile.name,ruc:d.issuer?.taxId||"",issuerRows:[["Dirección",d.issuer?.address],["Correo",d.issuer?.email],["Teléfono",d.issuer?.phone]],
    fiscalRows:[],entity:supplier?"Proveedor":"Cliente",buyer:d.contactName,buyerRows:[["Identificación",d.contactTaxId],["Dirección",d.contactAddress],["Fecha",date(d.date)],["Vencimiento",date(d.dueDate)]],
    lines:d.lines,totals:[["Subtotal sin impuestos",num(d.subtotal)],["Descuento incluido",num(d.lines.reduce((s,l)=>s+Number(l.discount||0),0))],["IVA",num(d.tax)]],
    total:num(d.total), notes:[["Referencia",d.reference],["Entrega",d.shipTo],["Vendedor",d.seller],["Observación",d.memo]].filter(r=>r[1]),payments:[],logo:company.logo};
}

export function receiptPrintData(company,p) {
  const d=company.documents.find(d=>d.id===p.documentId), account=company.accounts.find(a=>a.code===p.account);
  const m=commercialPrintData(company,d||{type:"sale",number:"",lines:[],total:0,subtotal:0,tax:0,issuer:company.profile});
  return {...m,title:p.type==="receipt"?"Recibo de cobro":"Comprobante de pago",classification:p.reversedBy?"Reversado":"Tesorería",number:p.reference||d?.number||"",buyerRows:[["Identificación",d?.contactTaxId],["Fecha",date(p.date)]],
    lines:[],totals:[["Importe aplicado",num(p.amount)]],total:num(p.amount),notes:[["Documento aplicado",d?.number],["Cuenta",account?.name],["Referencia",p.reference]].filter(r=>r[1]),payments:[]};
}

export function creditPrintData(company,n) {
  const d=company.documents.find(d=>d.id===n.documentId),m=commercialPrintData(company,d);
  return {...m,title:"Nota de crédito",classification:n.reversedBy?"Reversada":"Registro contable",number:n.number,
    buyerRows:[["Identificación",d.contactTaxId],["Fecha",date(n.date)],["Factura modificada",d.number]],lines:n.lines.map(l=>({...l,sku:d.lines[l.lineIndex]?.sku,price:d.lines[l.lineIndex]?.price,discount:undefined})),
    totals:[["Base",num(n.subtotal)],["IVA",num(n.tax)]],total:num(n.total),notes:[["Motivo",n.reason],["Aplicado a la factura",num(n.applied)+" USD"],["Reembolso",num(n.refund)+" USD"]],payments:[]};
}

function renderGuide(m) {
  const g=m.guide, issuer=g.issuer||{};
  const logo=validCompanyLogo(m.logo)?'<img class="doc-logo" src="'+h(m.logo)+'" alt="Logotipo de '+h(issuer.name)+'">':"";
  const header='<header class="doc-mast"><section>'+logo+'<h2>'+h(issuer.name)+'</h2><dl>'+pair("RUC",issuer.taxId)+pair("Dirección matriz",issuer.address)+'</dl></section><section class="doc-id"><p class="doc-caption">Registro interno de traslado</p><h1>Guía de remisión</h1><strong class="doc-number">'+h(g.number)+'</strong><dl>'+pair("Fecha de emisión",date(g.date))+pair("Estado",g.status==="void"?"Anulada":"Registrada")+(g.status==="void"?pair("Fecha de anulación",date(g.voidDate))+pair("Motivo de anulación",g.voidReason):"")+'</dl></section></header>';
  const carrier='<section class="doc-customer"><div><p class="doc-caption">Transportista</p><h3>'+h(g.carrier)+'</h3><dl>'+pair("Identificación",g.carrierTaxId)+pair("Placa",g.plate)+'</dl></div><dl>'+pair("Dirección de partida",g.origin)+pair("Inicio del traslado",date(g.start))+pair("Fin del traslado",date(g.end))+pair("Factura vinculada",g.documentNumber)+'</dl></section>';
  const destinations=g.recipients.map(r=>'<section><div class="doc-customer"><div><p class="doc-caption">Destinatario</p><h3>'+h(r.name)+'</h3><dl>'+pair("Identificación",r.taxId)+pair("Dirección de llegada",r.address)+'</dl></div><dl>'+pair("Motivo",r.reason)+pair("Ruta",r.route)+pair("Documento de sustento",r.reference)+'</dl></div><table class="doc-lines"><thead><tr><th>Código</th><th class="doc-detail">Bien transportado</th><th>Cantidad</th></tr></thead><tbody>'+r.items.map(l=>'<tr><td>'+h(l.sku)+'</td><td class="doc-detail">'+h(l.name)+'</td><td>'+h(decimal(l.qty))+'</td></tr>').join("")+'</tbody></table></section>').join("");
  return '<article class="veronica-document">'+header+carrier+destinations+'<footer>VERÓNICA SOFTWARE CONTABLE</footer></article>';
}
const commercialEN={
  "Factura de venta":"Sales invoice","Registro de compra":"Purchase record","Proforma":"Estimate","Orden de compra":"Purchase order",
  "Cotización a proveedor":"Request for quotation","Recibo de cobro":"Payment receipt","Comprobante de pago":"Payment voucher",
  "Nota de crédito":"Credit note","Débito de cartera":"Account debit","Tesorería":"Treasury","Anulado":"Voided","Reversado":"Reversed","Reversada":"Reversed",
  "Registro contable":"Accounting record","Documento comercial":"Commercial document","Dirección":"Address","Correo":"Email","Teléfono":"Phone",
  "Proveedor":"Supplier","Cliente":"Customer","Identificación":"Tax ID / identification","Fecha":"Date","Vencimiento":"Due date",
  "Subtotal sin impuestos":"Subtotal before tax","Descuento incluido":"Discount included","IVA":"VAT","Referencia":"Reference","Entrega":"Ship to",
  "Vendedor":"Salesperson","Observación":"Notes","Importe aplicado":"Amount applied","Documento aplicado":"Applied to document","Cuenta":"Account",
  "Factura modificada":"Original invoice","Base":"Tax base","Motivo":"Reason","Aplicado a la factura":"Applied to invoice","Reembolso":"Refund",
  "Código":"Item code","Cód. auxiliar":"Aux. code","Descripción":"Description","Cant.":"Qty","P. unitario":"Unit price","Descuento":"Discount",
  "Precio total":"Line total","Información adicional":"Additional information","Forma de pago":"Payment method","Total USD":"Total USD"
};
function renderSheet(m,{language="es",letterhead=false}={}) {
  if (m.kind === "dashboard") {
    const logo = validCompanyLogo(m.logo) ? '<img class="doc-logo" src="' + h(m.logo) + '" alt="">' : "";
    const rows = m.journals.map(entry => {
      const amounts = ["debit", "credit"].map(key => usd(entry.lines.reduce((sum, line) => sum + line[key], 0)));
      return "<tr>" + [humanDate(entry.date), entry.memo || "Asiento", ...amounts]
        .map(value => "<td>" + h(value) + "</td>").join("") + "</tr>";
    }).join("");
    return '<article class="veronica-document dashboard-document"><header class="doc-mast"><section>' +
      logo + '<p class="doc-caption">VERÓNICA SOFTWARE CONTABLE</p><h1>Resumen contable</h1><h2>' + h(m.issuer) +
      '</h2><p>Corte al ' + h(humanDate(m.number)) + ' · USD</p></section></header>' +
      '<section><h3>Indicadores</h3><dl>' + m.metrics.map(([label, value]) => pair(label, value)).join("") +
      '</dl></section><section><h3>Movimientos recientes</h3>' +
      (rows ? '<table class="doc-lines"><thead><tr><th>Fecha</th><th>Concepto</th><th>Debe</th><th>Haber</th></tr></thead><tbody>' +
        rows + '</tbody></table>' : '<p>Todavía no hay asientos en el libro diario.</p>') +
      '</section></article>';
  }
  if(m.kind==="transport")return renderGuide(m);
  const tr=label=>language==="en"?(commercialEN[label]||label):label;
  const showPair=([label,value])=>pair(tr(label),value);
  const aux=m.lines.some(l=>l.aux);
  const row=(k,v)=>'<div><span>'+h(tr(k))+'</span><strong>'+h(v)+'</strong></div>';
  const issuerRows=(m.issuerRows||[]).map(showPair).join("");
  const brand=(letterhead?"":(validCompanyLogo(m.logo)?'<img class="doc-logo" src="'+h(m.logo)+'" alt="'+h(m.issuer)+'">':"")+
    '<h2>'+h(m.issuer)+'</h2>'+(m.trade && m.trade!==m.issuer?'<p>'+h(m.trade)+'</p>':""));
  const head='<header class="doc-mast"><section>'+brand+'<dl>'+issuerRows+'</dl></section>'+
    '<section class="doc-id"><p class="doc-caption">'+h(tr(m.classification))+'</p><h1>'+h(tr(m.title))+'</h1><strong class="doc-number">'+h(m.number)+'</strong>'+
    '<dl>'+pair("RUC",m.ruc)+m.fiscalRows.map(showPair).join("")+'</dl>'+(m.key?'<div class="doc-barcode"><span>Clave de acceso</span>'+barcodeSvg(m.key)+'<small>'+h(m.key)+'</small></div>':"")+'</section></header>';
  const customer='<section class="doc-customer"><div><p class="doc-caption">'+h(tr(m.entity))+'</p><h3>'+h(m.buyer||"")+'</h3></div><dl>'+m.buyerRows.map(showPair).join("")+'</dl></section>';
  const headings=["Código",...(aux?["Cód. auxiliar"]:[]),"Descripción","Cant.","P. unitario","Descuento","Precio total"];
  const items=m.lines.length?'<table class="doc-lines"><thead><tr>'+headings.map(k=>'<th>'+h(tr(k))+'</th>').join("")+'</tr></thead><tbody>'+
    m.lines.map(l=>'<tr><td>'+h(l.sku||"")+'</td>'+(aux?'<td>'+h(l.aux||"")+'</td>':"")+'<td class="doc-detail">'+h(l.name)+(l.extra?'<small>'+h(l.extra)+'</small>':"")+'</td><td>'+h(decimal(l.qty))+'</td><td>'+h(decimal(l.price??0))+'</td><td>'+(l.discount===undefined?"—":h(num(l.discount)))+'</td><td>'+h(num(l.base))+'</td></tr>').join("")+'</tbody></table>':"";
  const notes=m.notes.length?'<section><h4>'+h(tr("Información adicional"))+'</h4><dl>'+m.notes.map(showPair).join("")+'</dl></section>':"";
  const pays=m.payments.length?'<section><h4>'+h(tr("Forma de pago"))+'</h4>'+m.payments.map(([p,v,t])=>'<p>'+h(p)+' · '+h(v)+' USD'+(t?' · '+h(t):"")+'</p>').join("")+'</section>':"";
  return '<article class="veronica-document" lang="'+language+'">'+head+customer+items+'<div class="doc-bottom"><div class="doc-supplement">'+notes+pays+'</div><section class="doc-totals">'+m.totals.map(r=>row(...r)).join("")+
    '<div class="doc-grand"><span>'+h(tr("Total USD"))+'</span><strong>'+h(m.total)+'</strong></div></section></div><footer>VERÓNICA SOFTWARE CONTABLE</footer></article>';
}

const printPreference="veronica-commercial-print-v1";
const pageProfiles={a4:"A4",letter:"letter",half:"8.5in 5.5in"};
function initialPrintFormat(){
  let saved;
  try {saved=JSON.parse(localStorage.getItem(printPreference));}catch{}
  return {language:saved?.language==="en"?"en":"es",paper:Object.hasOwn(pageProfiles,saved?.paper)?saved.paper:"a4",letterhead:saved?.letterhead===true};
}
export function openPrintPreview(model,logo,options={}) {
  const dialog=document.createElement("dialog");dialog.className="veronica-document-dialog";dialog.setAttribute("aria-label","Vista del documento");
  const config=model.commercialOptions?initialPrintFormat():{language:"es",paper:"a4",letterhead:false};
  const controls=model.commercialOptions?'<section class="doc-formats"><label>Idioma<select name="doc-language"><option value="es">Español</option><option value="en">English</option></select></label>'+
    '<label>Papel<select name="doc-size"><option value="a4">A4</option><option value="letter">Carta</option><option value="half">Media carta</option></select></label>'+
    '<label><input name="doc-letterhead" type="checkbox"> Papel membretado</label></section>':"";
  dialog.innerHTML='<nav class="doc-controls"><strong>'+h(model.title)+'</strong><div>'+(options.localXml?'<a href="https://srienlinea.sri.gob.ec/comprobantes-electronicos-internet/publico/validezComprobantes.jsf" rel="noopener noreferrer" target="_blank">Verificar XML en el SRI</a>':"")+'<button type="button" data-close>Cerrar</button><button type="button" data-paper>Imprimir / Guardar PDF</button></div></nav>'+controls+'<style data-page-css></style><div data-sheet></div>';
  const update=()=>{
    dialog.dataset.size=config.paper;
    // A single active dialog owns the page rule. Chromium can add an extra blank page with a named page inside a modal.
    dialog.querySelector("[data-page-css]").textContent="@media print{@page{size:"+pageProfiles[config.paper]+";margin:"+(config.paper==="half"?"8mm":"13mm")+"}}";
    dialog.querySelector("[data-sheet]").innerHTML=renderSheet({...model,logo:logo||model.logo},config);
  };
  if(model.commercialOptions) {
    const language=dialog.querySelector("[name=doc-language]"),paper=dialog.querySelector("[name=doc-size]"),letterhead=dialog.querySelector("[name=doc-letterhead]");
    language.value=config.language;paper.value=config.paper;letterhead.checked=config.letterhead;
    const change=()=>{
      Object.assign(config,{language:language.value,paper:paper.value,letterhead:letterhead.checked});
      try {localStorage.setItem(printPreference,JSON.stringify(config));}catch{}
      update();
    };
    language.onchange=paper.onchange=letterhead.onchange=change;
  }
  update();
  let previous="";
  dialog.querySelector("[data-close]").onclick=()=>dialog.close();
  dialog.querySelector("[data-paper]").onclick=()=>{previous=document.title;document.title=((config.language==="en"?commercialEN[model.title]:model.title)||model.title)+" "+model.number;window.print();};
  const restoreTitle=()=>{if(previous){document.title=previous;previous="";}};
  window.addEventListener("afterprint",restoreTitle);dialog.addEventListener("close",()=>{restoreTitle();window.removeEventListener("afterprint",restoreTitle);dialog.remove();},{once:true});
  document.body.append(dialog);dialog.showModal();
  return dialog;
}
export function openAuthorizedFile(company) {
  const dialog=document.createElement("dialog");dialog.setAttribute("aria-label","Abrir XML de autorización");
  dialog.innerHTML='<div class="dialog-head"><h2>Abrir RIDE de una factura</h2><button type="button" class="secondary">Cerrar</button></div><div class="dialog-body"><label>XML de autorización del SRI<input type="file" accept=".xml,application/xml,text/xml"></label><p role="alert" hidden></p></div>';
  dialog.querySelector("button").onclick=()=>dialog.close();
  dialog.querySelector("input").onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    try {
      if(file.size>3000000)throw Error("El archivo supera los 3 MB.");
      const bytes=await file.arrayBuffer(), header=new TextDecoder().decode(bytes.slice(0,180));
      const encoding=header.match(/encoding=["']([^"']+)["']/i)?.[1]||"utf-8";
      const model=fiscalPrintData(new TextDecoder(encoding,{fatal:true}).decode(bytes));
      dialog.close();openPrintPreview(model,model.ruc===company.profile.taxId?company.logo:"",{localXml:true});
    }catch(err){const msg=dialog.querySelector('[role="alert"]');msg.hidden=false;msg.textContent=err.message;}
  };
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
}
