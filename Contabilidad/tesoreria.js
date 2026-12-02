import {applyCommand,createCompany,cashAccounts,openDocumentsAt,closingInterest} from './engine.js';
import {ledgerArchive} from './client.js';
import {h,usd,day,humanDate,table,opt,download,CSV} from './presentation.js';

const titles={ar:'Cuentas por cobrar',ap:'Cuentas por pagar',bank:'Cuentas corrientes',journal:'Contabilidad',settings:'Utilitarios de la empresa'};
const actions={debitMemo:'Compras / débitos',advance:'Anticipo a cuenta',allocate:'Pagos por facturas',interestTerms:'Interés de mora',portfolioReport:'Reportes de cartera',subsidiaryClose:'Cierre de cartera',bankRegister:'Definir cuenta corriente',bankCategory:'Clasificaciones',bankMovement:'Depósitos / retiros',cheque:'Nuevo cheque',clearCheque:'Cheques cobrados',chequeLayout:'Formato del cheque',editManual:'Modificar asiento',accountSettings:'Modificar cuenta',accountingStart:'Inicio de contabilidad',activity:'Registro de actividades',check:'Chequear archivos',backup:'Respaldar información',restore:'Recuperar respaldo',printCheque:'Imprimir cheque'};
const input=(name,label,attributes='',value='')=>'<label>'+h(label)+'<input name="'+name+'" '+attributes+' value="'+h(value)+'"></label>';
const select=(name,label,options)=>'<label>'+h(label)+'<select required name="'+name+'">'+options+'</select></label>';
const button=(text,id)=>'<button type="button" class="secondary" data-op="'+id+'">'+h(text)+'</button>';
const amount=(name,label,value='')=>input(name,label,'required type="number" step=".01" min=".01"',value);
const dateInput=(name,label,value=day())=>input(name,label,'required type="date"',value);
const field=(name,label,value='')=>input(name,label,'required maxlength="150"',value);
const selected=(items,getValue,getLabel,value)=>items.map(x=>opt(getValue(x),getLabel(x),value)).join('');
const defaults={width:175,height:75,dateX:130,dateY:12,payeeX:21,payeeY:30,amountX:138,amountY:28,wordsX:21,wordsY:43};
const moneyWords=n=>{
  const small=['cero','uno','dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez','once','doce','trece','catorce','quince','dieciséis','diecisiete','dieciocho','diecinueve','veinte','veintiuno','veintidós','veintitrés','veinticuatro','veinticinco','veintiséis','veintisiete','veintiocho','veintinueve'];
  const cardinal=x=>{if(x<30)return small[x];if(x<100)return ['','','','treinta','cuarenta','cincuenta','sesenta','setenta','ochenta','noventa'][Math.floor(x/10)]+(x%10?' y '+small[x%10]:'');
    if(x===100)return 'cien';if(x<1000)return ['','ciento','doscientos','trescientos','cuatrocientos','quinientos','seiscientos','setecientos','ochocientos','novecientos'][Math.floor(x/100)]+(x%100?' '+cardinal(x%100):'');
    const scale=x>=1000000?1000000:1000,k=Math.floor(x/scale);
    const text=scale===1000?(k===1?'mil':cardinal(k).replace(/veintiuno$/,'veintiún').replace(/uno$/,'un')+' mil'):(k===1?'un millón':cardinal(k).replace(/veintiuno$/,'veintiún').replace(/uno$/,'un')+' millones');
    return text+(x%scale?' '+cardinal(x%scale):'');};
  const cents=Math.round(n*100);return cardinal(Math.floor(cents/100)).toUpperCase()+' CON '+String(cents%100).padStart(2,'0')+'/100';
};
function englishChequeAmount(amount) {
  const units=["zero","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen","eighteen","nineteen"];
  const tens=["","","twenty","thirty","forty","fifty","sixty","seventy","eighty","ninety"];
  const scales=[[1e12,"trillion"],[1e9,"billion"],[1e6,"million"],[1000,"thousand"],[100,"hundred"]];
  function words(n) {
    for (const [scale,label] of scales) if(n>=scale) return words(Math.floor(n/scale))+" "+label+(n%scale?" "+words(n%scale):"");
    if(n<20) return units[n];
    return tens[Math.floor(n/10)]+(n%10?"-"+units[n%10]:"");
  }
  const cents=Math.round(amount*100);
  return words(Math.floor(cents/100)).toUpperCase()+" AND "+String(cents%100).padStart(2,"0")+"/100";
}
function printCheque(row,layout,language) {
  const w=window.open('','_blank','popup,width=840,height=530');
  if(!w)throw new Error('Permita abrir la ventana de impresión.');
  w.opener=null;
  const x={...defaults,...layout};
  const span=(key,text)=>'<div style="position:absolute;left:'+Number(x[key+'X'])+'mm;top:'+Number(x[key+'Y'])+'mm">'+h(text)+'</div>';
  const english=language==="en";
  w.document.write('<!doctype html><html lang="'+(english?'en':'es')+'"><meta charset="utf-8"><title>Cheque '+h(row.number)+'</title><style>@page{size:'+Number(x.width)+'mm '+Number(x.height)+'mm;margin:0}html,body{margin:0;font:11pt Arial}main{position:relative;width:'+Number(x.width)+'mm;height:'+Number(x.height)+'mm;overflow:hidden}</style><main>'+
    span('date',row.date.split('-').reverse().join('/'))+span('payee',row.contactName)+span('amount',Number(row.amount).toFixed(2))+span('words',english?englishChequeAmount(row.amount):moneyWords(row.amount))+'</main></html>');
  w.document.close();w.focus();w.print();
}
export function inspectBooks(s) {
  const checks=[];
  for(const j of s.journals){const delta=j.lines.reduce((v,l)=>v+Math.round(l.debit*100)-Math.round(l.credit*100),0);
    if(delta || j.lines.some(l=>!s.accounts.some(a=>a.code===l.account)))checks.push('Asiento '+j.number+': revise el cuadre o la cuenta.');
  }
  for(const doc of s.documents.filter(d=>['sale','purchase'].includes(d.type)&&d.status!=='void')){
    const paid=s.payments.filter(p=>p.documentId===doc.id&&!p.reversedBy).reduce((a,v)=>a+Math.round(v.amount*100),0);
    const ret=s.withholdings.filter(p=>p.documentId===doc.id&&!p.reversedBy).reduce((a,v)=>a+Math.round(v.total*100),0);
    const notes=(s.creditNotes||[]).filter(p=>p.documentId===doc.id&&!p.reversedBy).reduce((a,v)=>a+Math.round(v.applied*100),0);
    if(Math.round(doc.total*100)-paid-ret-notes!==Math.round(doc.balance*100))checks.push('Saldo de documento '+doc.number+' no coincide con el auxiliar.');
  }
  for(const a of s.advances||[]){if(a.reversedBy)continue;const used=s.payments.filter(p=>p.advanceId===a.id&&!p.reversedBy).reduce((v,p)=>v+Math.round(p.amount*100),0);
    if(Math.round(a.total*100)-used!==Math.round(a.balance*100))checks.push('Saldo de anticipo '+a.memo+' inconsistente.');}
  for(const item of s.items.filter(i=>i.kind==='stock')){let qty=0,value=0;
    for(const m of s.movements.filter(m=>m.itemId===item.id)){qty+=Math.round(m.qty*1e6);value+=Math.round(m.value*100);
      if(qty!==Math.round(m.onHand*1e6)||value!==Math.round(m.stockValue*100)){checks.push('Kárdex de '+item.sku+' no cuadra.');break;}}}
  return checks;
}
const sha=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');
export async function openTreasury({company,companyId,save,readOnly,kind}) {
  const d=document.createElement('dialog'); d.setAttribute('aria-label',titles[kind]);document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});
  const q=s=>d.querySelector(s), qa=s=>Array.from(d.querySelectorAll(s));
  const isAR=kind==='ar',type=isAR?'sale':'purchase',partyLabel=isAR?'Cliente':'Proveedor';
  const choices={ar:['allocate','advance','debitMemo','portfolioReport','interestTerms','subsidiaryClose'],ap:['allocate','advance','debitMemo','portfolioReport','interestTerms','subsidiaryClose'],bank:['bankRegister','bankMovement','cheque','clearCheque','bankCategory','printCheque','chequeLayout'],journal:['editManual','accountSettings','activity'],settings:['accountingStart','activity','check','backup','restore','chequeLayout']};
  const readable=['portfolioReport','printCheque','activity','backup','check'];
  let mode='',notice='',active=false,retry=null,logRows=[];
  const accountOptions=(filter=()=>true,value)=>selected(company.accounts.filter(filter),a=>a.code,a=>a.code+' · '+a.name,value);
  const mono=a=>cashAccounts.includes(a.code)||a.cashAccount;
  const banks=a=>mono(a)&&a.code!==cashAccounts[0];
  const parties=()=>company.contacts.filter(c=>c.kind==='both'||c.kind===(isAR?'customer':'supplier'));
  const contacts=()=>select('contactId',partyLabel,selected(parties(),c=>c.id,c=>c.name));
  const cheques=()=>company.cheques||[];
  const docList=id=>company.documents.filter(doc=>doc.type===type&&doc.contactId===id&&doc.balance>0&&doc.status!=='void');
  const options=(obj)=>Object.entries(obj).map(([key,v])=>opt(key,v)).join('');
  const note=s=>{q('[role=alert]').textContent=s;};
  function html(){
    const controls=choices[kind].filter(k=>!readOnly||readable.includes(k)).map(k=>button(actions[k],k)).join('');
    d.innerHTML='<div class="dialog-head"><h2>'+h(titles[kind])+'</h2><button type="button" class="secondary" data-exit>Cerrar</button></div><div class="dialog-body"><div class="actions">'+controls+'</div><p role="status">'+h(notice)+'</p><p role="alert"></p><section data-content></section></div>';
    if(!mode && ['ar','ap'].includes(kind)){
      const advances=(company.advances||[]).filter(a=>a.type===type&&!a.reversedBy);
      q('[data-content]').innerHTML='<h3>Anticipos</h3>'+table(['Fecha',partyLabel,'Referencia','#Importe','#Disponible'],advances.map(a=>[humanDate(a.date),h(company.contacts.find(c=>c.id===a.contactId)?.name||''),h(a.memo),usd(a.total),usd(a.balance)]),'Sin anticipos registrados.');
    }
    if(!mode && kind==='bank')q('[data-content]').innerHTML=table(['Banco','Cuenta corriente','Cuenta contable','Próximo cheque'],(company.bankRegisters||[]).map(b=>[h(b.bank),h(b.number),h(b.account),h(b.nextNumber)]),'Sin cuentas corrientes definidas.');
    q('[data-exit]').onclick=()=>{if(!active)d.close()};qa('[data-op]').forEach(b=>b.onclick=()=>{if(!active){notice='';void draw(b.dataset.op);}});
  }
  function form(body,submitLabel='Guardar'){
    q('[data-content]').innerHTML='<h3>'+h(actions[mode])+'</h3><form><div class="form-grid">'+body+'</div><p class="dialog-actions"><button type="submit" class="primary">'+h(submitLabel)+'</button></p></form>';
  }
  async function draw(op){
    mode=op;html();const area=q('[data-content]');if(!mode)return;
    if(readOnly&&!readable.includes(mode))return;
    try{
      if(mode==='portfolioReport'){
        const reports={payments:'Resumen de pagos',paid:'Documentos pagados',pending:'Saldos de cartera',...(isAR?{commission:'Comisión por cobros'}:{})};
        area.innerHTML='<div class="form-grid">'+select('report','Informe',options(reports))+dateInput('from','Desde',day().slice(0,7)+'-01')+dateInput('to','Hasta')+input('rate','Comisión sobre cobro sin IVA (%)','type="number" min="0" max="100" step=".01"',0)+'</div><div data-results></div>'+button('Descargar CSV','csv');
        const refresh=()=>{
          const r=q('[name=report]').value,from=q('[name=from]').value,to=q('[name=to]').value,rate=Number(q('[name=rate]').value);
          q('[name=rate]').closest('label').hidden=r!=='commission';
          const target=q('[data-results]');logRows=[];
          if(!from||!to||from>to||(r==='commission'&&(rate<0||rate>100))){target.textContent='Revise el período y el porcentaje.';return;}
          const docs=openDocumentsAt(company,to).filter(x=>x.type===type);
          let headers=[],results=[];
          if(r==='paid'||r==='pending'){
            headers=[partyLabel,'Documento','Fecha','Vencimiento','#Total','#Saldo al corte'];
            results=docs.filter(x=>r==='pending'?x.balance>0:x.balance===0&&company.journals.some(j=>j.date>=from&&j.date<=to&&company.payments.concat(company.withholdings,company.creditNotes||[]).some(p=>p.documentId===x.id&&p.id===j.sourceId))).map(x=>[x.contactName,x.number,x.date,x.dueDate,x.total,x.balance]);
          }else{
            const events=[];
            for(const p of company.payments){
              const doc=company.documents.find(x=>x.id===p.documentId&&x.type===type);if(!doc)continue;
              for(const [when,sign] of [[p.date,1],[p.reversedOn,-1]]){
                if(!when||when<from||when>to)continue;
                events.push({doc,p,date:when,amount:Math.round(p.amount*100)*sign/100});
              }
            }
            if(r==='payments'){
              headers=['Fecha',partyLabel,'Documento','Referencia','#Importe'];
              results=events.sort((a,b)=>a.date.localeCompare(b.date)).map(x=>[x.date,x.doc.contactName,x.doc.number,x.p.reference||'',x.amount]);
            }else{
              headers=['Vendedor','Documento','Fecha','#Cobro','#Base sin IVA','#Comisión'];
              results=events.filter(e=>!e.doc.auxiliary&&e.doc.seller).map(e=>{
                const net=Math.round(e.amount*100*e.doc.subtotal/e.doc.total)/100;
                return [e.doc.seller,e.doc.number,e.date,e.amount,net,Math.round(net*rate)/100];
              });
            }
          }
          logRows=[headers.map(v=>v.replace(/^#/,'')),...results];
          target.innerHTML=table(headers,results.map(row=>row.map((cell,i)=>headers[i].startsWith('#')?usd(cell):h(cell))),'Sin movimientos para el informe.');
        };
        area.querySelectorAll('input,select').forEach(el=>el.oninput=refresh);
        q('[data-op=csv]').onclick=()=>CSV('cartera',logRows);refresh();return;
      }
      if(mode==='check'){
        const errors=inspectBooks(company);area.innerHTML='<h3>Chequear archivos</h3><p>'+company.journals.length+' asientos · '+company.documents.length+' documentos · '+company.items.length+' artículos.</p>'+
        (errors.length?'<ul>'+errors.map(e=>'<li>'+h(e)+'</li>').join('')+'</ul>':'<p>Los asientos, saldos de cartera y movimientos de inventario cuadran.</p>');return;
      }
      if(mode==='activity'||mode==='backup'){
        area.textContent='Leyendo el historial…';const a=await ledgerArchive(companyId);if(mode!==op||!d.open)return;
        if(op==='backup'){download('VERONICA-respaldo-libros-'+day()+'.json', JSON.stringify({...a,checksum:await sha(a)}), 'application/json');
          area.textContent='Respaldo de '+a.revision+' operaciones contables guardado. Los archivos de autorización fiscal se descargan desde cada comprobante.';return;}
        logRows=a.events.map(e=>[e.revision,e.postedAt?.slice(0,19).replace('T',' ')||'',actions[e.command.type]||({profile:'Empresa',contact:'Tercero',item:'Artículo',sale:'Factura de venta',purchase:'Compra',journal:'Asiento',reverse:'Reverso',payment:'Cobro o pago'}[e.command.type])||e.command.type,
           e.command.data.number||e.command.data.name||e.command.data.memo||e.command.data.reference||'']);
        area.innerHTML='<h3>Registro de actividades</h3>'+button('Descargar CSV','csv')+table(['Actividad','Fecha (UTC)','Operación','Referencia'],[...logRows].reverse().map(r=>r.map(h)),'Sin operaciones.');
        q('[data-op=csv]').onclick=()=>CSV('actividades',[['Actividad','Fecha UTC','Operación','Referencia'],...logRows]);return;
      }
      if(mode==='restore'){form('<p class="full">Recupera operaciones posteriores a la última revisión de la misma empresa. El historial existente debe coincidir con el respaldo.</p>'+input('file','Respaldo de libros','type="file" accept=".json,application/json" required'),'Revisar y recuperar');}
      if(mode==='accountingStart')form(dateInput('date','Inicio de contabilidad',company.accountingStart||day()));
      if(mode==='interestTerms'){
        form(contacts()+dateInput('date','Vigente desde')+input('rate','Tasa mensual acordada (%)','required type="number" step=".01" min="0" max="100"',0)+select('offset','Cuenta de intereses',accountOptions(a=>a.type===(isAR?'income':'expense'),isAR?'4.1.02':'5.2.01'))+
          '<p class="full">El cierre mensual aplica interés simple al saldo vencido. La tasa 0 desactiva los cargos desde la fecha indicada.</p><div class="full" data-terms></div>');
        const show=()=>{const terms=(company.interestTerms||[]).filter(t=>t.type===type&&t.contactId===q('[name=contactId]').value).sort((a,b)=>b.date.localeCompare(a.date));
          q('[data-terms]').innerHTML=table(['Vigente desde','Tasa mensual','Cuenta'],terms.map(t=>[humanDate(t.date),h(t.rate)+' %',h(t.offset)]),'Sin tasa de interés acordada.');
          const applicable=terms.find(t=>t.date<=q('[name=date]').value);
          q('[name=rate]').value=applicable?.rate||0;if(applicable)q('[name=offset]').value=applicable.offset;};
        q('[name=contactId]').onchange=show;q('[name=date]').onchange=show;show();
      }
      if(mode==='subsidiaryClose'){
        form(dateInput('date','Cerrar movimientos hasta')+'<p>Último cierre: '+h(company.auxClosed?.[type]||'Sin cierre')+'</p><div class="full" data-interest></div>','Cerrar cartera');
        const show=()=>{const cutoff=q('[name=date]').value,rows=cutoff?closingInterest(company,type,cutoff):[];
          q('[data-interest]').innerHTML=rows.length?'<h3>Intereses a contabilizar</h3>'+table(['Documento','Fin de mes','#Saldo vencido','Tasa mensual','#Interés'],rows.map(r=>[h(r.number),humanDate(r.end),usd(r.base),h(r.rate)+' %',usd(r.amount)]))+
            '<label><input required type="checkbox" name="confirmInterest"> Registrar intereses por '+usd(rows.reduce((n,r)=>n+Math.round(r.amount*100),0)/100)+'</label>':'<p>Sin intereses pendientes para este cierre.</p>';};
        q('[name=date]').onchange=show;show();
      }
      if(mode==='advance')form(contacts()+dateInput('date','Fecha')+amount('amount','Importe')+select('account','Caja o banco',accountOptions(mono))+field('memo','Referencia del anticipo'));
      if(mode==='debitMemo')form(contacts()+field('number','Número de débito')+dateInput('date','Fecha')+dateInput('dueDate','Vencimiento')+field('memo','Concepto')+amount('amount','Importe')+select('offset','Contrapartida contable',accountOptions(a=>!mono(a),isAR?'4.1.02':'5.2.01')));
      if(mode==='allocate'){
        form(contacts()+dateInput('date','Fecha')+field('reference','Referencia')+'<div data-method class="full"></div><div data-alloc class="full"></div>','Registrar pago');
        const fill=()=>{const id=q('[name=contactId]').value;
          const advances=(company.advances||[]).filter(a=>a.type===type&&a.contactId===id&&a.balance>0&&!a.reversedBy);
          q('[data-method]').innerHTML=select('source','Medio',opt('cash','Caja o banco')+advances.map(a=>opt(a.id,'Anticipo · '+a.memo+' · '+usd(a.balance))).join(''))+select('account','Caja o banco',accountOptions(mono));
          const docs=docList(id).sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
          q('[data-alloc]').innerHTML=docs.length?input('spread','Distribuir importe por vencimiento','type="number" min="0" step=".01"')+'<button type="button" class="secondary" data-spread>Distribuir</button>'+table(['Documento','Vencimiento','#Saldo','#Aplicar'],docs.map(x=>[h(x.number),humanDate(x.dueDate),usd(x.balance),'<input aria-label="Aplicar a '+h(x.number)+'" type="number" step=".01" min="0" max="'+x.balance+'" data-pay="'+h(x.id)+'">'])):'<p>El tercero no tiene documentos pendientes.</p>';
          if(q('[data-spread]'))q('[data-spread]').onclick=()=>{let n=Math.round(Number(q('[name=spread]').value)*100);for(const el of qa('[data-pay]')){const value=Math.min(n,Math.round(Number(el.max)*100));el.value=value?(value/100).toFixed(2):'';n-=value;}};
          q('[name=source]').onchange=()=>q('[name=account]').closest('label').hidden=q('[name=source]').value!=='cash';};q('[name=contactId]').onchange=fill;fill();
      }
      if(mode==='bankRegister'){
        form(select('account','Cuenta contable de banco',accountOptions(banks))+field('bank','Banco')+field('number','Número de cuenta')+input('nextNumber','Próximo cheque','inputmode="numeric" maxlength="12"'));
        const fill=()=>{const row=(company.bankRegisters||[]).find(r=>r.account===q('[name=account]').value);for(const k of ['bank','number','nextNumber'])q('[name='+k+']').value=row?.[k]||'';};q('[name=account]').onchange=fill;fill();
      }
      if(mode==='bankCategory')form(field('name','Nombre de la clasificación')+select('offset','Cuenta de enlace',accountOptions())+table(['Clasificación','Cuenta'],(company.bankCategories||[]).map(c=>[h(c.name),h(c.offset)])));
      if(mode==='bankMovement'||mode==='cheque'){
        const isCheque=mode==='cheque';form((isCheque?'':select('kind','Operación',options({deposit:'Depósito',withdrawal:'Retiro',transfer:'Transferencia entre cuentas'})))+
          select('account',isCheque?'Cuenta del banco':'Cuenta de origen o depósito',accountOptions(isCheque?banks:mono))+dateInput('date','Fecha')+
          input('number',isCheque?'Número de cheque':'Referencia','maxlength="50" '+(isCheque?'required':''))+(isCheque?field('payee','Beneficiario'):'')+field('memo','Concepto')+
          '<div data-split class="full"></div><button type="button" data-more class="secondary">Agregar contrapartida</button>');
        const add=()=>{const row=document.createElement('div');row.className='line-block form-grid';
          const isTransfer=q('[name=kind]')?.value==='transfer';const cats=isTransfer?[]:(company.bankCategories||[]);
          row.innerHTML=select('offset',isTransfer?'Cuenta de destino':'Cuenta o clasificación',accountOptions(isTransfer?mono:()=>true)+cats.map(c=>opt('cat:'+c.id,'Clasificación · '+c.name)).join(''))+
            amount('splitAmount','Importe')+'<button type="button" class="secondary">Quitar</button>';row.querySelector('button').onclick=()=>row.remove();q('[data-split]').append(row);};
        q('[data-more]').onclick=add;add();if(q('[name=kind]'))q('[name=kind]').onchange=()=>{q('[data-split]').replaceChildren();add();};
        if(isCheque){const fill=()=>{q('[name=number]').value=(company.bankRegisters||[]).find(b=>b.account===q('[name=account]').value)?.nextNumber||'';};q('[name=account]').onchange=fill;fill();}
      }
      if(mode==='clearCheque'||mode==='printCheque'){
        const eligible=cheques().filter(c=>!c.reversedBy && (mode==='printCheque'?c.direction==='issued':!company.reconciliations.some(r=>r.account===c.account && r.lines.includes(c.id))));
        form(select('id','Cheque',selected(eligible,c=>c.id,c=>c.number+' · '+c.contactName+' · '+usd(c.amount)+(c.clearedOn?' · Cobrado':'')))+(mode==='clearCheque'?select('clear','Estado',options({yes:'Cobrado',no:'En tránsito'}))+dateInput('date','Fecha de cobro'):select('language','Idioma de impresión',options({es:'Español',en:'English'}))),
          mode==='clearCheque'?'Guardar estado':'Imprimir en formulario preimpreso');
      }
      if(mode==='chequeLayout'){
        const fields={width:'Ancho del cheque',height:'Alto del cheque',date:'Fecha',payee:'Beneficiario',amount:'Importe',words:'Importe en letras'},layout={...defaults,...company.chequeLayout};
        form('<p class="full">Medidas en milímetros desde la esquina superior izquierda. Imprima a escala 100 %.</p>'+Object.keys(defaults).map(k=>input(k,(fields[k]||fields[k.slice(0,-1)]+' '+k.slice(-1))+' (mm)','required type="number" min="0" max="420" step=".1"',layout[k])).join(''));
      }
      if(mode==='accountSettings'){
        form(select('code','Cuenta',accountOptions())+field('name','Nombre de la cuenta')+select('action','Acción',options({rename:'Modificar nombre',remove:'Eliminar cuenta sin uso'})));
        const fill=()=>{q('[name=name]').value=company.accounts.find(a=>a.code===q('[name=code]').value)?.name||'';};q('[name=code]').onchange=fill;fill();
      }
      if(mode==='editManual'){
        const all=company.journals.filter(j=>j.sourceType==='journal'&&!j.reversedBy && (!company.closedThrough || j.date>company.closedThrough));
        form(select('journalId','Asiento manual',selected(all,j=>j.id,j=>j.number+' · '+j.date+' · '+j.memo))+dateInput('date','Fecha de corrección')+field('memo','Concepto')+input('reference','Referencia','maxlength="100"')+input('source','Fuente','maxlength="100"')+'<div class="full" data-lines></div><button type="button" data-more class="secondary">Agregar línea</button>');
        const add=(l={})=>{const el=document.createElement('div');el.className='line-block form-grid';el.innerHTML=select('account','Cuenta',accountOptions(()=>true,l.account))+input('debit','Debe','type="number" min="0" step=".01"',l.debit||'')+input('credit','Haber','type="number" min="0" step=".01"',l.credit||'')+'<button type="button" class="secondary">Quitar</button>';el.querySelector('button').onclick=()=>el.remove();q('[data-lines]').append(el);};
        const load=()=>{const j=all.find(j=>j.id===q('[name=journalId]').value);q('[data-lines]').replaceChildren();for(const k of ['memo','reference','source'])q('[name='+k+']').value=j?.[k]||'';if(j)j.lines.forEach(add);};q('[name=journalId]').onchange=load;q('[data-more]').onclick=()=>add();load();
      }
      const f=q('form');if(f)f.onsubmit=submit;
    }catch(e){note(e.message);}
  }
  async function submit(e){
    e.preventDefault();if(active)return;const f=e.target, p=Object.fromEntries(new FormData(f));const btn=f.querySelector('[type=submit]');
    active=true;btn.disabled=true;note('');
    try {
      if(mode==='printCheque'){printCheque(cheques().find(c=>c.id===p.id)||(()=>{throw new Error('Seleccione un cheque emitido.');})(),company.chequeLayout,p.language);return;}
      if(readOnly)throw new Error('Empresa de consulta.');
      if(mode==='restore'){
        if(!p.file?.size)throw new Error('Seleccione un respaldo de libros.');
        const {checksum,...a}=JSON.parse(await p.file.text());
        if(a.format!=='VERONICA-libros-v1'||a.companyId!==companyId||!Array.isArray(a.events)||a.revision!==a.events.length||await sha(a)!==checksum)throw new Error('Respaldo inválido o de otra empresa.');
        const live=await ledgerArchive(companyId);
        if(live.revision>a.revision||live.events.some((v,i)=>JSON.stringify(v.command)!==JSON.stringify(a.events[i].command)))throw new Error('El historial actual contiene operaciones diferentes o más recientes.');
        let preview=createCompany(a.profile);
        for(const [i,event] of a.events.entries()){if(event.revision!==i+1)throw new Error('Secuencia del respaldo inválida.');preview=applyCommand(preview,event.command);}
        const count=a.revision-live.revision;
        if(count && !confirm('¿Recuperar '+count+' operaciones de la empresa?'))return;
        for(const row of a.events.slice(live.revision))company=(await save(row.command)).company;
        notice=count?count+' operaciones recuperadas.':'El libro ya contiene todas las operaciones del respaldo.';await draw('');return;
      }
      let commandType=mode;
      if(['allocate','advance','debitMemo','interestTerms','subsidiaryClose'].includes(mode))p.type=type;
      if(mode==='allocate'){if(p.source!=='cash')p.advanceId=p.source;delete p.source;delete p.spread;p.lines=qa('[data-pay]').filter(el=>Number(el.value)>0).map(el=>({documentId:el.dataset.pay,amount:el.value}));}
      if(mode==='bankMovement'||mode==='cheque'){commandType='bankMovement';if(mode==='cheque')p.kind='cheque';p.lines=qa('[data-split] .line-block').map(el=>{const v=el.querySelector('select').value;return {...(v.startsWith('cat:')?{categoryId:v.slice(4)}:{offset:v}),amount:el.querySelector('input').value};});delete p.offset;delete p.splitAmount;}
      if(mode==='editManual')p.lines=qa('[data-lines] .line-block').map(el=>Object.fromEntries([...el.querySelectorAll('input,select')].map(e=>[e.name,e.value])));
      if(mode==='subsidiaryClose' && p.confirmInterest){const rows=closingInterest(company,type,p.date);p.confirmInterest=true;p.interestCount=rows.length;p.interestTotal=rows.reduce((n,r)=>n+Math.round(r.amount*100),0)/100;}
      if(mode==='clearCheque')p.clear=p.clear==='yes';
      if(mode==='accountSettings')p.remove=p.action==='remove';
      if((mode==='subsidiaryClose'||p.remove)&&!confirm(mode==='subsidiaryClose'?'¿Cerrar la cartera hasta '+p.date+'?':'¿Eliminar la cuenta sin uso?'))return;
      const fingerprint=JSON.stringify([commandType,p]);
      if(retry?.fingerprint!==fingerprint)retry={fingerprint,id:crypto.randomUUID()};
      const command={id:retry.id,type:commandType,data:p};applyCommand(company,command);
      const result=await save(command);company=result.company;retry=null;notice=result.pending?'Operación pendiente de sincronizar.':'Operación guardada.';await draw('');
    }catch(err){note(err.message);}
    finally{active=false;btn.disabled=false;}
  }
  html();d.addEventListener('cancel',event=>{if(active)event.preventDefault();});d.showModal();
}
