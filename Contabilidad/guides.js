import { day, h, humanDate, opt, table } from "./presentation.js";
import { openPrintPreview } from "./documents.js";

const field=(name,label,value="",attrs="required")=>'<label>'+h(label)+'<input name="'+name+'" value="'+h(value)+'" '+attrs+'></label>';
const button=(action,label)=>'<button type="button" class="secondary" data-guide="'+action+'">'+h(label)+'</button>';
const fields=(node,names)=>Object.fromEntries(names.map(name=>[name,node.querySelector('[name="'+name+'"]').value.trim()]));
const recipientFields=["name","taxId","address","reason","route","reference"];

function appendLine(recipient,line={}) {
  const row=document.createElement("div");row.className="form-grid";row.dataset.goods="";
  row.innerHTML=field("sku","Código",line.sku,"maxlength=60")+field("description","Bien transportado",line.name,'required maxlength=200')+
    field("qty","Cantidad",line.qty??1,'type=number required min=0.000001 step=0.000001')+button("remove","Quitar bien");
  row.querySelector("button").onclick=()=>row.remove();
  recipient.querySelector("[data-items]").append(row);
}
function appendRecipient(container,r={}) {
  const section=document.createElement("section");section.dataset.recipient="";
  section.innerHTML='<h3>Destinatario</h3><div class="form-grid">'+field("name","Nombre o razón social",r.name)+field("taxId","Identificación del destinatario",r.taxId)+
    field("address","Dirección de llegada",r.address)+field("reason","Motivo del traslado",r.reason)+field("route","Ruta",r.route,"maxlength=250")+
    field("reference","Documento de sustento",r.reference,"maxlength=100")+'</div><div data-items></div><div class="actions">'+button("add-item","Agregar bien")+button("remove","Quitar destinatario")+'</div>';
  section.querySelector('[data-guide="add-item"]').onclick=()=>appendLine(section);
  section.querySelector('[data-guide="remove"]').onclick=()=>section.remove();
  (r.items?.length?r.items:[{}]).forEach(l=>appendLine(section,l));
  container.append(section);
}

export function openGuides({company,save,readOnly=false,documentId="",create=false,voidId=""}) {
  const dialog=document.createElement("dialog");dialog.setAttribute("aria-label","Guías de remisión");document.body.append(dialog);
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  const records=()=>company.transportGuides||[];
  function frame(body){
    dialog.innerHTML='<div class="dialog-head"><h2>Guías de remisión</h2>'+button("close","Cerrar")+'</div><div class="dialog-body">'+body+'</div>';
    dialog.querySelector('[data-guide="close"]').onclick=()=>dialog.close();
    const back=dialog.querySelector('[data-guide="back"]');if(back)back.onclick=list;
  }
  function submit(form,type,collect) {
    let previous="",id="";
    form.onsubmit=async e=>{
      e.preventDefault();const send=form.querySelector('[type="submit"]');if(send.disabled)return;
      const error=form.querySelector('[role="alert"]');send.disabled=true;error.textContent="";
      try {
        const data=collect(),signature=JSON.stringify(data);if(previous!==signature){id=crypto.randomUUID();previous=signature;}
        const result=await save({type,data,id});company=result.company;list();
      }catch(err){error.textContent=err.message;}finally{send.disabled=false;}
    };
  }
  function list() {
    const guides=[...records()].reverse();
    frame((readOnly?"":'<div class="actions">'+button("create","Nueva guía")+'</div>')+table(["Número","Fecha","Transportista","Placa","Estado",""],guides.map(g=>[
      h(g.number),humanDate(g.date),h(g.carrier),h(g.plate),g.status==="void"?"Anulada":"Registrada",
      '<button type="button" class="cell-link" data-print="'+h(g.id)+'">Ver / PDF</button>'+(!readOnly && g.status!=="void"?' <button type="button" class="cell-link" data-void="'+h(g.id)+'">Anular</button>':"")
    ]),"No hay guías de remisión registradas."));
    const create=dialog.querySelector('[data-guide="create"]');if(create)create.onclick=()=>edit();
    for(const btn of dialog.querySelectorAll("[data-print]"))btn.onclick=()=>{
      const guide=records().find(g=>g.id===btn.dataset.print);openPrintPreview({kind:"transport",title:"Guía de remisión",number:guide.number,guide,logo:company.logo});
    };
    for(const btn of dialog.querySelectorAll("[data-void]"))btn.onclick=()=>cancel(records().find(g=>g.id===btn.dataset.void));
  }
  function cancel(guide) {
    frame('<h3>Anular guía '+h(guide.number)+'</h3><form><div class="form-grid">'+field("date","Fecha de anulación",day(),'type=date required')+
      field("reason","Motivo de anulación","","maxlength=250 required")+'</div><p role="alert"></p><div class="dialog-actions">'+button("back","Volver")+'<button type="submit" class="primary">Anular guía</button></div></form>');
    const form=dialog.querySelector("form");submit(form,"voidGuide",()=>({...fields(form,["date","reason"]),guideId:guide.id}));
  }
  function edit(linkId="") {
    const sales=company.documents.filter(d=>d.type==="sale" && !d.auxiliary && d.status!=="void");
    const next=records().reduce((n,g)=>Math.max(n,Number(/^GR-(\d{1,8})$/.exec(g.number)?.[1]||0)),0)+1;
    frame('<form><p>Registro interno de traslado</p><div class="form-grid">'+field("number","Número","GR-"+String(next).padStart(6,"0"))+
      field("date","Fecha de emisión",day(),"type=date required")+field("start","Inicio del traslado",day(),"type=date required")+field("end","Fin del traslado",day(),"type=date required")+
      field("origin","Dirección de partida",company.profile.address)+field("carrier","Transportista")+field("carrierTaxId","Identificación del transportista")+field("plate","Placa del vehículo")+
      '<label>Factura vinculada<select name="documentId">'+opt("","Sin vincular",linkId)+sales.map(d=>opt(d.id,d.number+" · "+d.contactName,linkId)).join("")+'</select></label></div><div data-recipients></div>'+
      '<div class="actions">'+button("add-recipient","Agregar destinatario")+'</div><p role="alert"></p><div class="dialog-actions">'+button("back","Volver")+'<button type="submit" class="primary">Guardar guía</button></div></form>');
    const form=dialog.querySelector("form"),select=form.elements.documentId,recipients=form.querySelector("[data-recipients]");
    const populate=()=>{
      const d=sales.find(d=>d.id===select.value);recipients.replaceChildren();
      appendRecipient(recipients,d?{name:d.contactName,taxId:d.contactTaxId,address:d.shipTo||d.contactAddress,reason:"Venta",reference:d.number,items:d.lines}:{});
    };
    select.onchange=populate;populate();form.querySelector('[data-guide="add-recipient"]').onclick=()=>appendRecipient(recipients);
    submit(form,"transportGuide",()=>({...fields(form,["number","date","start","end","origin","carrier","carrierTaxId","plate","documentId"]),
      recipients:[...form.querySelectorAll("[data-recipient]")].map(r=>({...fields(r,recipientFields),items:[...r.querySelectorAll("[data-goods]")].map(l=>{
        const {sku,description,qty}=fields(l,["sku","description","qty"]);return {sku,name:description,qty};
      })}))}));
  }
  if(voidId && !readOnly)cancel(records().find(g=>g.id===voidId));
  else if((create||documentId) && !readOnly)edit(documentId);else list();
  dialog.showModal();
}
