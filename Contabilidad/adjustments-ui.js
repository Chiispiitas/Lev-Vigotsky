import {applyCommand,returnableLines,cashAccounts} from './engine.js';
import {h,usd,qty,day,humanDate,opt,table,info} from './presentation.js';

const findDoc=(s,id)=>s.documents.find(d=>d.id===id);
const recordButton=(r)=>'<button type="button" class="cell-link" data-record="'+h(r.id)+'">'+h(r.number)+'</button>';
function chequeStatus(company,c) {
  if(c.reversedBy) return 'Anulado';
  return company.reconciliations.some(r=>r.account===c.account && r.lines.includes(c.id))?'Conciliado':c.clearedOn?'Cobrado':'En tránsito';
}
export function openAdjustments({company,save,kind,readOnly=false}) {
  const bank=kind==='bank',title=bank?'Registro de cheques':'Notas de crédito de '+(kind==='purchase'?'compras':'ventas');
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-label',title);
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  let busy=false, retry, notification='';
  function frame(body) {
    dialog.innerHTML='<div class="dialog-head"><h2>'+title+'</h2><button class="secondary" data-close>Cerrar</button></div><div class="dialog-body">'+
      (notification?'<p role="status">'+h(notification)+'</p>':'')+body+'</div>';
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    const back=dialog.querySelector('[data-back]');
    if(back) back.onclick=list;
  }
  const records=()=>bank?company.cheques||[]:(company.creditNotes||[]).filter(n=>n.documentType===kind);
  const back='<button type="button" class="secondary" data-back>Volver al registro</button>';
  function list() {
    const data=[...records()].reverse();
    const heads=bank?['Fecha','Cheque','Movimiento','Tercero','#Importe','Estado']:['Fecha','Nota','Factura','#Total','#Aplicado','#Reembolso','Estado'];
    const line=r=>bank?[humanDate(r.date),recordButton(r),r.direction==='issued'?'Emitido':'Recibido',h(r.contactName),usd(r.amount),chequeStatus(company,r)]:
      [humanDate(r.date),recordButton(r),h(findDoc(company,r.documentId)?.number),usd(r.total),usd(r.applied),usd(r.refund),r.reversedBy?'Anulada':'Registrada'];
    frame((readOnly?'':'<div class="actions"><button type="button" class="primary" data-new>'+ (bank?'Registrar cheque':'Registrar nota de crédito')+'</button></div>')+
      table(heads,data.map(line),bank?'No hay cheques registrados.':'No hay notas de crédito registradas.'));
    const add=dialog.querySelector('[data-new]');
    if(add) add.onclick=()=>edit();
    for(const button of dialog.querySelectorAll('[data-record]')) button.onclick=()=>detail(data.find(r=>r.id===button.dataset.record));
  }
  function detail(r) {
    const doc=findDoc(company,r.documentId);
    const items=bank?info([['Factura',doc?.number],['Tercero',r.contactName],['Banco emisor',r.bank],['Cuenta contable',r.account],
      ['Importe',usd(r.amount)],['Estado',chequeStatus(company,r)]]):
      info([['Factura',doc?.number],['Tercero',doc?.contactName],['Motivo',r.reason],['Subtotal',usd(r.subtotal)],['IVA',usd(r.tax)],
        ['Total',usd(r.total)],['Aplicado a la factura',usd(r.applied)],['Reembolso',usd(r.refund)],['Estado',r.reversedBy?'Anulada':'Registrada']])+
      table(['Artículo','#Cantidad','#Base','#IVA','#Total'],r.lines.map(l=>[h(l.name),qty(l.qty),usd(l.base),usd(l.tax),usd(l.total)]));
    frame('<h3>'+h(r.number)+' · '+humanDate(r.date)+'</h3>'+items+'<div class="dialog-actions">'+back+
      '<button type="button" class="secondary" data-print>Imprimir</button></div>');
    dialog.querySelector('[data-print]').onclick=async()=>{
      if(bank){window.print();return;}
      const {creditPrintData,openPrintPreview}=await import('./documents.js');
      openPrintPreview(creditPrintData(company,r));
    };
  }
  function edit() {
    notification='';
    const docs=company.documents.filter(d=>['sale','purchase'].includes(d.type)&&d.status!=='void' &&
      (bank?d.balance>0:d.type===kind && returnableLines(company,d.id).some(l=>l.remaining>0)));
    if(!docs.length) {
      frame('<p>'+ (bank?'No hay facturas con saldo pendiente.':'No hay facturas con líneas disponibles para devolución.')+'</p>'+back);
      return;
    }
    const accounts=company.accounts.filter(a=>bank?(a.code===cashAccounts[1]||a.cashAccount):(cashAccounts.includes(a.code)||a.cashAccount));
    frame('<form><div class="form-grid"><label>Factura<select name="documentId">'+docs.map(d=>opt(d.id,(d.type==='sale'?'Venta ':'Compra ')+d.number+' · '+d.contactName+' · '+usd(d.total))).join('')+
      '</select></label><label>Fecha<input type="date" name="date" value="'+day()+'" required></label><label>'+ (bank?'Número de cheque':'Número de nota de crédito')+
      '<input name="number" maxlength="'+(bank?'50':'70')+'" required></label>'+
      (bank?'<label>Banco emisor<input name="bank" maxlength="120" required></label><label>Importe del cheque<input name="amount" type="number" min=".01" step=".01" required></label>':
        '<label>Motivo<input name="reason" maxlength="450" required></label>')+
      '<label>'+ (bank?'Cuenta bancaria':'Cuenta para el reembolso')+'<select name="account">'+accounts.map(a=>opt(a.code,a.code+' · '+a.name)).join('')+
      '</select></label></div><div data-lines></div><p data-preview role="status"></p><p role="alert"></p><div class="dialog-actions">'+back+
      '<button type="submit" class="primary">'+(bank?'Contabilizar cheque':'Contabilizar nota de crédito')+'</button></div></form>');
    const form=dialog.querySelector('form');
    function lines() {
      const doc=findDoc(company,form.elements.documentId.value);
      form.elements.date.min=doc.date;
      if(bank) {
        form.elements.amount.max=doc.balance;
        form.elements.amount.value=doc.balance;
        form.querySelector('[data-lines]').textContent=doc.type==='sale'?'Cheque recibido del cliente.':'Cheque emitido al proveedor.';
      } else {
        form.querySelector('[data-lines]').innerHTML='<h3>Devolución por artículo</h3>'+table(['Artículo','#Disponible','#Cantidad a devolver',...(doc.type==='sale'?['Reingresar a inventario']:[])],
          returnableLines(company,doc.id).filter(l=>l.remaining>0).map(l=>[h(l.name),qty(l.remaining),
            '<input aria-label="Cantidad a devolver de '+h(l.name)+'" type="number" min="0" max="'+l.remaining+'" step=".000001" value="0" data-line="'+l.lineIndex+'">',...(doc.type==='sale'?[doc.lines[l.lineIndex].kind==='stock'?'<input type="checkbox" aria-label="Reingresar '+h(l.name)+'" data-restock="'+l.lineIndex+'" checked>':'—']:[])]));
      }
      preview();
    }
    function read() {
      const data=Object.fromEntries(new FormData(form));
      if(!bank) data.lines=Array.from(form.querySelectorAll('[data-line]')).filter(input=>Number(input.value)>0)
        .map(input=>({lineIndex:Number(input.dataset.line),qty:input.value,restock:form.querySelector('[data-restock="'+input.dataset.line+'"]')?.checked??true}));
      return {type:bank?'cheque':'creditNote',data};
    }
    function preview() {
      form.querySelector('[data-preview]').textContent='';
      if(bank) return;
      try {
        const cmd=read();
        cmd.data.reason ||= 'Devolución';
        cmd.data.number ||= 'PREV-'+crypto.randomUUID();
        const next=applyCommand(company,{...cmd,id:crypto.randomUUID()});
        const n=next.creditNotes.at(-1);
        form.querySelector('[data-preview]').textContent='Total '+usd(n.total)+' · Aplicado a la factura '+usd(n.applied)+' · Reembolso '+usd(n.refund);
      }catch { /* Show the exact error on submit. */ }
    }
    form.elements.documentId.onchange=lines;
    form.oninput=preview;
    form.onsubmit=async event=>{
      event.preventDefault();
      if(busy) return;
      const cmd=read(),signature=JSON.stringify(cmd);
      if(retry?.signature!==signature) retry={signature,id:crypto.randomUUID()};
      cmd.id=retry.id;
      busy=true;
      const submit=form.querySelector('[type="submit"]');
      submit.disabled=true;
      try {
        const local=applyCommand(company,cmd),result=await save(cmd);
        company=result?.company||local;
        notification=(bank?'Cheque registrado.':'Nota de crédito registrada.')+(result?.pending?' Pendiente de sincronizar.':'');
        retry=null;list();
      }catch(e){form.querySelector('[role="alert"]').textContent=e.message;}
      finally{busy=false;submit.disabled=false;}
    };
    lines();
  }
  list();dialog.showModal();
}
