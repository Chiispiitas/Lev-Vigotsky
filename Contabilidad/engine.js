/* Shared by the browser and Wix. All journal postings and stock costs use integer cents. */
const codes = {
  cash: '1.1.01', bank: '1.1.02', customers: '1.1.03', stock: '1.1.04',
  vatIn: '1.1.05', withheldVat: '1.1.06', withheldIncome: '1.1.07',
  vendors: '2.1.01', vatOut: '2.1.02', vatDue: '2.1.03', incomeDue: '2.1.04',
  capital: '3.1.01', sales: '4.1.01', services: '4.1.02', adjustmentIncome: '4.2.01',
  cogs: '5.1.01', operating: '5.2.01', adjustmentExpense: '5.2.02'
};
const catalog = [
  ['cash','Caja','asset'], ['bank','Bancos','asset'], ['customers','Cuentas por cobrar','asset'],
  ['stock','Inventario de mercaderías','asset'], ['vatIn','IVA crédito tributario','asset'],
  ['withheldVat','Retenciones de IVA por cobrar','asset'], ['withheldIncome','Retenciones de renta por cobrar','asset'],
  ['vendors','Cuentas por pagar','liability'], ['vatOut','IVA en ventas','liability'],
  ['vatDue','Retenciones de IVA por pagar','liability'], ['incomeDue','Retenciones de renta por pagar','liability'],
  ['capital','Capital','equity'], ['sales','Ventas de mercaderías','income'], ['services','Ingresos por servicios','income'],
  ['adjustmentIncome','Sobrantes de inventario','income'], ['cogs','Costo de mercaderías vendidas','expense'],
  ['operating','Gastos operacionales','expense'], ['adjustmentExpense','Faltantes de inventario','expense']
];
export const initialAccounts = Object.freeze(catalog.map(([key,name,type]) => Object.freeze({code:codes[key], name, type})));
export const cashAccounts = [codes.cash,codes.bank];
function requireValue(test, message) { if (!test) throw new Error(message); }
function label(value, name, limit = 200) {
  requireValue(typeof value === 'string' && value.trim() && value.trim().length <= limit, 'Revise ' + name + '.');
  return value.trim();
}
function optional(value, name, limit) { return value == null || value === '' ? '' : label(value,name,limit); }
function identifier(value) {
  const id = label(value,'el identificador',100);
  requireValue(/^[a-zA-Z0-9_.:-]+$/.test(id) && !['__proto__','constructor','prototype'].includes(id), 'Identificador inválido.');
  return id;
}
function dateOnly(value) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), 'Ingrese una fecha válida.');
  const parsed = new Date(value+'T12:00:00Z');
  requireValue(Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value, 'La fecha no existe.');
  return value;
}
function postingDate(s,value) {
  const date = dateOnly(value);
  requireValue(!s.closedThrough || date > s.closedThrough, 'El período está cerrado.');
  return date;
}
// Parse a decimal exactly once, without rounding an input that exceeds its permitted precision.
function scaled(value, places, description, minimum = 0) {
  requireValue(typeof value === 'string' || typeof value === 'number', 'Revise ' + description + '.');
  const raw = String(value).trim();
  requireValue(raw.length < 30 && /^-?\d+(\.\d+)?$/.test(raw), 'Revise ' + description + '.');
  const [whole, rawFraction = ''] = raw.replace('-','').split('.');
  const fraction = rawFraction.replace(/0+$/,'');
  requireValue(fraction.length <= places, 'Demasiados decimales en ' + description + '.');
  const n = Number(whole + fraction.padEnd(places,'0')) * (raw.startsWith('-') ? -1 : 1);
  requireValue(Number.isSafeInteger(n) && Math.abs(n) <= 9999999999999 && n >= minimum, 'Importe fuera de rango en ' + description + '.');
  return n;
}
const cents = (v) => scaled(v,2,'el importe');
const money = (v) => v / 100;
function ratio(a,b,c) {
  const numerator = BigInt(a)*BigInt(b);
  const denominator = BigInt(c);
  const result = Number((numerator + denominator/2n) / denominator);
  requireValue(Number.isSafeInteger(result) && result <= 9999999999999, 'El importe excede el máximo por movimiento.');
  return result;
}
function sum(a,b) {
  const result = a+b;
  requireValue(Number.isSafeInteger(result) && Math.abs(result)<=9999999999999, 'El total excede el límite contable.');
  return result;
}
function rate(v) {
  const n = scaled(v,2,'el porcentaje');
  requireValue(n<=10000,'El porcentaje debe ser entre 0 y 100.');
  return n;
}
function lookup(list,id,what='El registro') {
  const result = list.find(row => row.id === id);
  requireValue(result,what+' no existe.');
  return result;
}
function getAccount(s,code) {
  const row = s.accounts.find(a=>a.code===code);
  requireValue(row,'No existe la cuenta '+String(code).slice(0,30)+'.');
  return row;
}
function rows(v,min=1) {
  requireValue(Array.isArray(v) && v.length>=min && v.length<=250, 'Revise las líneas del movimiento (máximo 250).');
  return v;
}
function profileFields(p) {
  const taxId = optional(p.taxId,'el RUC',13);
  requireValue(!taxId || /^\d{13}$/.test(taxId), 'El RUC debe tener 13 dígitos.');
  return {name:label(p.name,'el nombre de la empresa',150),taxId,address:optional(p.address,'la dirección',250),
    email:optional(p.email,'el correo',150),phone:optional(p.phone,'el teléfono',50)};
}
export function createCompany(profile = {}) {
  return {version:1, profile:profileFields({name:'Mi empresa',...profile}), closedThrough:'',
    accounts:initialAccounts.map(a=>({...a})), contacts:[], items:[], documents:[], journals:[], payments:[],
    withholdings:[], creditNotes:[], cheques:[], movements:[], reconciliations:[], closures:[], tills:[], processed:[]};
}
function post(s,id,date,memo,entries,sourceType,sourceId=id) {
  let debit=0,credit=0;
  const lines=entries.filter(line=>line.debit || line.credit).map(line=>{
    const d=line.debit || 0,c=line.credit || 0;
    getAccount(s,line.account);
    requireValue(Number.isSafeInteger(d) && Number.isSafeInteger(c) && d>=0 && c>=0 && !(d&&c),'Línea de asiento inválida.');
    debit=sum(debit,d); credit=sum(credit,c);
    return {account:line.account,debit:money(d),credit:money(c)};
  });
  requireValue(lines.length>=2 && debit===credit,'El asiento debe cuadrar y tener importes positivos.');
  requireValue(!s.journals.some(j=>j.id===id),'La referencia de asiento ya existe.');
  const till=s.tills?.at(-1);
  if(till && lines.some(l=>l.account===codes.cash)) {
    requireValue(date>=(till.closedOn||till.date),'La fecha es anterior a la última apertura o cierre de caja.');
  }
  for (const rec of s.reconciliations) {
    requireValue(date>rec.date || !lines.some(line=>line.account===rec.account), 'La cuenta ya está conciliada hasta '+rec.date+'.');
  }
  const journal={id,number:s.journals.length+1,date,memo,lines,sourceType,sourceId,total:money(debit)};
  s.journals.push(journal);
  return journal;
}
function stockPosition(s,itemId,asOf='9999-12-31') {
  let qty=0,value=0,lastDate='';
  for (const m of s.movements) {
    if(m.itemId!==itemId || m.date>asOf) continue;
    qty=sum(qty,scaled(m.qty,6,'la cantidad',-Infinity));
    value=sum(value,scaled(m.value,2,'el costo',-Infinity));
    lastDate=m.date;
  }
  return {qty,value,lastDate};
}
function stockMove(s,itemId,qty,value,date,sourceId,reason) {
  const position=stockPosition(s,itemId);
  requireValue(date>=position.lastDate,'La fecha es anterior al último movimiento del artículo.');
  const endQty=sum(position.qty,qty),endValue=sum(position.value,value);
  requireValue(endQty>=0 && endValue>=0,'Existencias o costo insuficientes.');
  requireValue(endQty || !endValue,'El artículo quedaría sin unidades y con costo remanente.');
  s.movements.push({itemId,date,sourceId,reason,qty:qty/1e6,value:money(value),onHand:endQty/1e6,stockValue:money(endValue)});
}
function issueCost(s,itemId,qty) {
  const stock=stockPosition(s,itemId);
  requireValue(qty<=stock.qty,'Existencias insuficientes para '+lookup(s.items,itemId).name+'.');
  return ratio(stock.value,qty,stock.qty);
}
function docLines(s,data) {
  return rows(data.lines).map(line=>{
    const item=lookup(s.items,line.itemId,'El artículo');
    const qty=scaled(line.qty,6,'la cantidad',1),price=scaled(line.price??item.price,6,'el precio');
    const gross=ratio(qty,price,1e10),discount=cents(line.discount??0);
    requireValue(discount<=gross,'El descuento supera el valor de la línea.');
    const base=gross-discount,taxRate=rate(line.taxRate??item.taxRate),tax=ratio(base,taxRate,10000);
    const taxCategory=optional(line.taxCategory,'el código de tarifa IVA',10);
    return {itemId:item.id,sku:item.sku,name:item.name,kind:item.kind,qty:qty/1e6,price:price/1e6,discount:money(discount),taxCategory,
      taxRate:taxRate/100,base:money(base),tax:money(tax),total:money(sum(base,tax))};
  });
}
function document(s,type,data,id) {
  const date=postingDate(s,data.date), contact=lookup(s.contacts,data.contactId,'El contacto');
  const number=label(data.number,'el número de documento',70),dueDate=dateOnly(data.dueDate||date);
  requireValue(dueDate>=date,'El vencimiento debe ser igual o posterior a la emisión.');
  const outgoing=type==='sale'||type==='quote', provisional=type==='quote'||type==='order';
  requireValue(!s.documents.some(d=>d.type===type && (outgoing||d.contactId===contact.id) &&
    d.number.toUpperCase()===number.toUpperCase()), 'Ya existe ese número de documento.');
  const lines=docLines(s,data);
  let base=0,tax=0;
  for(const l of lines) {base=sum(base,cents(l.base));tax=sum(tax,cents(l.tax));}
  const total=sum(base,tax);
  requireValue(total>0,'El total debe ser mayor que cero.');
  for (const [expected,actual] of [[data.expectedSubtotal,base],[data.expectedTax,tax],[data.expectedTotal,total]]) {
    requireValue(expected==null || cents(expected)===actual,'Los importes calculados difieren del documento de origen.');
  }
  const accessKey=optional(data.accessKey,'la clave de acceso',49);
  if(accessKey) {
    requireValue(type==='purchase' && /^\d{49}$/.test(accessKey),'La clave de acceso de la compra debe tener 49 dígitos.');
    requireValue(!s.documents.some(d=>d.accessKey===accessKey),'Ya se registró la clave de acceso.');
  }
  const record={id,type,number,date,dueDate,contactId:contact.id,contactName:contact.name,contactTaxId:contact.taxId,
    contactAddress:contact.address||'',issuer:{...s.profile},accessKey,memo:optional(data.memo,'la descripción',450),
    lines,subtotal:money(base),tax:money(tax),total:money(total),paid:0,withheld:0,balance:provisional?0:money(total),
    status:provisional?'open':'pending'};
  s.documents.push(record);
  if (provisional) return record;
  const entries=[];
  for (const l of lines) {
    const qty=scaled(l.qty,6,'la cantidad'), net=cents(l.base),stock=l.kind==='stock';
    if(outgoing) {
      entries.push({account:stock?codes.sales:codes.services,credit:net});
      if(stock) {
        const cost=issueCost(s,l.itemId,qty);
        l.cost=money(cost);
        stockMove(s,l.itemId,-qty,-cost,date,id,'sale');
        entries.push({account:codes.cogs,debit:cost},{account:codes.stock,credit:cost});
      }
    } else {
      entries.push({account:stock?codes.stock:codes.operating,debit:net});
      if(stock) stockMove(s,l.itemId,qty,net,date,id,'purchase');
    }
  }
  if(outgoing) entries.push({account:codes.vatOut,credit:tax},{account:codes.customers,debit:total});
  else entries.push({account:codes.vatIn,debit:tax},{account:codes.vendors,credit:total});
  post(s,id,date,(outgoing?'Venta ':'Compra ')+number,entries,type);
  return record;
}
function openDocument(s,data,date) {
  const doc=lookup(s.documents,data.documentId,'El documento');
  requireValue(['sale','purchase'].includes(doc.type) && doc.status!=='void','Seleccione una compra o venta vigente.');
  requireValue(date>=doc.date,'La fecha es anterior a la del documento.');
  const linked=[...s.payments,...s.withholdings,...(s.creditNotes||[])].filter(r=>r.documentId===doc.id);
  requireValue(linked.every(r=>date>=(r.reversedOn||r.date)), 'La fecha es anterior al último movimiento del documento.');
  return doc;
}
function settle(doc,field,amount) {
  const next=cents(doc[field]||0)+amount;
  requireValue(next>=0,'Importe aplicado inválido.');
  doc[field]=money(next);
  const balance=cents(doc.total)-cents(doc.paid)-cents(doc.withheld)-cents(doc.creditApplied||0);
  requireValue(balance>=0,'El importe excede el saldo pendiente.');
  doc.balance=money(balance);
  doc.status=balance===0?'paid':balance===cents(doc.total)?'pending':'partial';
}
function payment(s,data,id) {
  const date=postingDate(s,data.date), doc=openDocument(s,data,date), amount=cents(data.amount);
  const account=getAccount(s,data.account);
  requireValue(account.type==='asset' && (cashAccounts.includes(account.code)||account.cashAccount), 'Seleccione una cuenta de caja o bancos.');
  requireValue(amount>0,'El importe debe ser mayor que cero.');
  const reference=optional(data.reference,'la referencia',120),incoming=doc.type==='sale';
  settle(doc,'paid',amount);
  const debit=incoming?account.code:codes.vendors,credit=incoming?codes.customers:account.code;
  post(s,id,date,(incoming?'Cobro ':'Pago ')+doc.number,[{account:debit,debit:amount},{account:credit,credit:amount}],'payment');
  s.payments.push({id,date,documentId:doc.id,contactId:doc.contactId,amount:money(amount),account:account.code,reference,type:incoming?'receipt':'payment'});
}
function withholding(s,data,id) {
  const date=postingDate(s,data.date),doc=openDocument(s,data,date),number=label(data.number,'el número',70);
  requireValue(!s.withholdings.some(w=>w.number===number && (doc.type==='purchase' ? w.documentType==='purchase' : w.contactId===doc.contactId && w.documentType==='sale')), 'Número de retención duplicado.');
  const inbound=doc.type==='sale',entries=[];
  let total=0;
  const lines=rows(data.lines).map(l=>{
    const base=cents(l.base),percent=rate(l.rate),amount=ratio(base,percent,10000);
    requireValue(['iva','renta'].includes(l.kind) && base>0 && amount>0,'Revise el impuesto y la base de retención.');
    const account=l.kind==='iva'?(inbound?codes.withheldVat:codes.vatDue):(inbound?codes.withheldIncome:codes.incomeDue);
    entries.push({account,[inbound?'debit':'credit']:amount}); total=sum(total,amount);
    return {kind:l.kind,code:label(l.code,'el código de retención',20),base:money(base),rate:percent/100,amount:money(amount)};
  });
  for(const [kind,ceiling] of [['iva',doc.tax],['renta',doc.subtotal]]) {
    const old=s.withholdings.filter(w=>w.documentId===doc.id && !w.reversedBy).flatMap(w=>w.lines);
    const applied=[...old,...lines].filter(l=>l.kind===kind).reduce((v,l)=>sum(v,cents(l.amount)),0);
    requireValue(applied<=cents(ceiling),'La retención excede el importe del impuesto o su base en el documento.');
  }
  settle(doc,'withheld',total);
  entries.push({account:inbound?codes.customers:codes.vendors,[inbound?'credit':'debit']:total});
  post(s,id,date,'Retención '+number,entries,'withholding');
  s.withholdings.push({id,number,date,documentId:doc.id,documentType:doc.type,contactId:doc.contactId,lines,total:money(total)});
}
function adjustment(s,data,id) {
  const date=postingDate(s,data.date),item=lookup(s.items,data.itemId,'El artículo');
  const qty=scaled(data.qty,6,'la cantidad',-Infinity),memo=label(data.memo,'el motivo del movimiento',450);
  requireValue(qty!==0 && item.kind==='stock','Seleccione un artículo de inventario y una cantidad distinta de cero.');
  const opening=data.opening===true;
  requireValue(!opening || (qty>0 && !s.movements.some(m=>m.itemId===item.id)),'El inventario inicial debe ser el primer movimiento del artículo.');
  const value=qty>0?ratio(qty,scaled(data.unitCost,6,'el costo unitario'),1e10):issueCost(s,item.id,-qty);
  stockMove(s,item.id,qty,qty>0?value:-value,date,id,opening?'opening':'adjustment');
  if(value) {
    const offset=opening?codes.capital:qty>0?codes.adjustmentIncome:codes.adjustmentExpense;
    post(s,id,date,memo,[{account:codes.stock,[qty>0?'debit':'credit']:value},{account:offset,[qty>0?'credit':'debit']:value}],'adjustment');
  }
}
function manual(s,data,id) {
  const date=postingDate(s,data.date),memo=label(data.memo,'el concepto del asiento',450);
  const entries=rows(data.lines,2).map(l=>{
    const account=getAccount(s,l.account);
    requireValue(![codes.customers,codes.vendors,codes.stock].includes(account.code),
      'La cuenta '+account.name+' requiere un movimiento en su módulo auxiliar.');
    const debit=cents(l.debit||0),credit=cents(l.credit||0);
    requireValue((debit>0)!==(credit>0),'Ingrese el valor en el debe o el haber de cada línea.');
    return {account:account.code,debit,credit};
  });
  post(s,id,date,memo,entries,'journal');
}
function reverse(s,data,id) {
  const entry=lookup(s.journals,data.journalId,'El asiento'),date=postingDate(s,data.date);
  const reason=label(data.reason,'el motivo del reverso',450);
  requireValue(!entry.reversedBy && !['reverse','closeYear'].includes(entry.sourceType),'El asiento ya está reversado o corresponde a un reverso o cierre anual.');
  requireValue(date>=entry.date,'No se puede reversar antes de la fecha del asiento.');
  if(['sale','purchase'].includes(entry.sourceType)) {
    const doc=lookup(s.documents,entry.sourceId);
    requireValue(!doc.paid && !doc.withheld && !doc.creditApplied && !(s.creditNotes||[]).some(n=>n.documentId===doc.id&&!n.reversedBy),
      'Reverse primero los cobros, pagos, notas de crédito y retenciones.');
    for(const p of [...s.payments,...s.withholdings,...(s.creditNotes||[])].filter(p=>p.documentId===doc.id)) {
      requireValue(p.reversedBy && date>=p.reversedOn,'Revise las fechas de los movimientos relacionados.');
    }
    doc.status='void';doc.balance=0;doc.voidDate=date;
  } else if(entry.sourceType==='creditNote') {
    const note=lookup(s.creditNotes,entry.sourceId),doc=openDocument(s,note,date);
    requireValue(!s.creditNotes.slice(s.creditNotes.indexOf(note)+1).some(n=>n.documentId===doc.id&&!n.reversedBy),
      'Reverse primero las notas de crédito posteriores de esta factura.');
    settle(doc,'creditApplied',-cents(note.applied));
    note.reversedBy=id;note.reversedOn=date;
  } else if(entry.sourceType==='payment' || entry.sourceType==='withholding') {
    const isPayment=entry.sourceType==='payment';
    const record=lookup(isPayment?s.payments:s.withholdings,entry.sourceId),doc=openDocument(s,record,date);
    requireValue(!(s.creditNotes||[]).some(n=>n.documentId===doc.id && !n.reversedBy && n.refund>0),
      'Reverse primero la nota de crédito con reembolso.');
    settle(doc,isPayment?'paid':'withheld',-cents(isPayment?record.amount:record.total));
    record.reversedBy=id;record.reversedOn=date;
    const cheque=s.cheques?.find(c=>c.id===entry.sourceId);
    if(cheque) {cheque.reversedBy=id;cheque.reversedOn=date;}
  }
  const changes=s.movements.filter(m=>m.sourceId===entry.sourceId);
  for(const itemId of new Set(changes.map(m=>m.itemId))) {
    const history=s.movements.filter(m=>m.itemId===itemId);
    const lastIndex=history.findLastIndex(m=>m.sourceId===entry.sourceId);
    const later=history.slice(lastIndex+1);
    // Later stock activity must be undone before restoring its original average cost.
    const active=later.filter(m=>m.reason!=='reverse' && !s.journals.some(j=>j.sourceId===m.sourceId && j.reversedBy));
    requireValue(active.length===0,'El artículo tiene movimientos posteriores. Reviértalos primero.');
  }
  for(const m of [...changes].reverse()) {
    stockMove(s,m.itemId,-scaled(m.qty,6,'la cantidad',-Infinity),-scaled(m.value,2,'el costo',-Infinity),date,id,'reverse');
  }
  const lines=entry.lines.map(l=>({account:l.account,debit:cents(l.credit),credit:cents(l.debit)}));
  post(s,id,date,'Reverso · '+reason,lines,'reverse',entry.id);
  entry.reversedBy=id;entry.reversedOn=date;
}
function reconcile(s,data,id) {
  const date=postingDate(s,data.date),account=getAccount(s,data.account);
  requireValue(cashAccounts.includes(account.code)||account.cashAccount,'Seleccione una cuenta monetaria.');
  const prior=s.reconciliations.filter(r=>r.account===account.code);
  const previous=prior.at(-1);
  requireValue(!previous || date>previous.date,'La fecha debe ser posterior a la última conciliación.');
  const lines=rows(data.lines,0);
  const cleared=new Set(prior.flatMap(r=>r.lines));
  let total=previous?scaled(previous.statementBalance,2,'el saldo',-Infinity):0;
  for(const key of lines) {
    const journal=lookup(s.journals,key,'El asiento');
    requireValue(!cleared.has(key) && journal.date<=date,'El asiento ya está conciliado o es posterior a la fecha de corte.');
    const entries=journal.lines.filter(l=>l.account===account.code);
    requireValue(entries.length,'El asiento no corresponde a esta cuenta.');
    for(const l of entries) total=sum(total,cents(l.debit)-cents(l.credit));
    cleared.add(key);
  }
  const statementBalance=scaled(data.statementBalance,2,'el saldo del estado de cuenta',-Infinity);
  requireValue(total===statementBalance,'El saldo conciliado ('+money(total).toFixed(2)+') difiere del estado de cuenta.');
  s.reconciliations.push({id,date,account:account.code,statementBalance:money(total),lines:[...lines]});
}
function saveContact(s,p,id) {
  const key=p.id?identifier(p.id):id,old=s.contacts.find(c=>c.id===key);
  const kind=label(p.kind||'both','el tipo de contacto',30);
  const taxId=optional(p.taxId,'la identificación',35),name=label(p.name,'el nombre',150);
  requireValue(!taxId || !s.contacts.some(c=>c.id!==key && c.taxId===taxId),'La identificación ya pertenece a otro contacto.');
  const fields={id:key,name,kind,taxId,address:optional(p.address,'la dirección',250),
    email:optional(p.email,'el correo',150),phone:optional(p.phone,'el teléfono',50)};
  if(old) Object.assign(old,fields); else s.contacts.push(fields);
}
function saveItem(s,p,id) {
  const key=p.id?identifier(p.id):id,old=s.items.find(i=>i.id===key);
  const sku=label(p.sku,'el código del artículo',60),kind=p.kind;
  requireValue(['stock','service'].includes(kind),'Seleccione inventario o servicio.');
  requireValue(!s.items.some(i=>i.id!==key && i.sku.toUpperCase()===sku.toUpperCase()),'El código del artículo ya existe.');
  requireValue(!old || old.kind===kind || !s.documents.some(d=>d.lines.some(l=>l.itemId===key)) && !s.movements.some(m=>m.itemId===key),
    'No se puede cambiar el tipo de un artículo con movimientos.');
  const fields={id:key,name:label(p.name,'el artículo',150),sku,kind,price:scaled(p.price??0,6,'el precio')/1e6,taxRate:rate(p.taxRate)/100};
  if(old) Object.assign(old,fields); else s.items.push(fields);
}
function saveAccount(s,p) {
  const code=label(p.code,'el código de cuenta',40),name=label(p.name,'el nombre de la cuenta',150);
  requireValue(/^\d+(\.\d+)*$/.test(code) && !s.accounts.some(a=>a.code===code),'Código de cuenta inválido o duplicado.');
  const type=p.type;
  requireValue(['asset','liability','equity','income','expense'].includes(type),'Tipo de cuenta inválido.');
  s.accounts.push({code,name,type,cashAccount:type==='asset' && p.cashAccount===true});
}
function convert(s,p,id) {
  const original=lookup(s.documents,p.documentId);
  requireValue(original.status==='open' && ['quote','order'].includes(original.type),'Seleccione un documento abierto.');
  requireValue(dateOnly(p.date)>=original.date,'La fecha debe ser posterior o igual a la del documento de origen.');
  const next=document(s,original.type==='quote'?'sale':'purchase',{...p,contactId:original.contactId,lines:original.lines,memo:original.memo},id);
  next.originId=original.id;original.convertedTo=id;original.status='converted';
}
function closePeriod(s,p,id) {
  const date=postingDate(s,p.date);
  s.closedThrough=date;s.closures.push({date,id});
}
function closeYear(s,p,id) {
  const date=dateOnly(p.date), year=date.slice(0,4), first=year+'-01-01';
  requireValue(date===year+'-12-31','El cierre anual corresponde al 31 de diciembre.');
  const prior=s.closures.filter(c=>c.type==='annual');
  requireValue(!prior.some(c=>c.date>=date),'El ejercicio ya fue cerrado.');
  const closedYears=new Set(prior.map(c=>c.date.slice(0,4)));
  const nominal=new Set(s.accounts.filter(a=>['income','expense'].includes(a.type)).map(a=>a.code));
  requireValue(!s.journals.some(j=>j.date<first && !closedYears.has(j.date.slice(0,4)) && j.lines.some(l=>nominal.has(l.account))),
    'Cierre primero los ejercicios anteriores con ingresos o gastos.');
  requireValue(s.journals.some(j=>j.date>=first && j.date<=date),'No hay asientos en el ejercicio seleccionado.');
  requireValue(!s.tills?.some(t=>t.status==='open' && t.date<=date),'Cierre la caja antes de cerrar el ejercicio.');
  const code=p.retainedAccount||'3.2.01';
  if(!s.accounts.some(a=>a.code===code) && code==='3.2.01') {
    s.accounts.push({code,name:'Resultados acumulados',type:'equity'});
  }
  requireValue(getAccount(s,code).type==='equity','Seleccione una cuenta patrimonial para resultados acumulados.');
  const rows=accountBalances(s,date,first).filter(a=>nominal.has(a.code));
  let result=0;
  const entries=[];
  for(const a of rows) {
    const creditBalance=cents(a.credit)-cents(a.debit);
    if(!creditBalance) continue;
    result=sum(result,creditBalance);
    entries.push({account:a.code,[creditBalance>0?'debit':'credit']:Math.abs(creditBalance)});
  }
  if(result) entries.push({account:code,[result>0?'credit':'debit']:Math.abs(result)});
  if(entries.length) post(s,id,date,'Cierre del ejercicio '+year,entries,'closeYear');
  s.closures.push({id,type:'annual',date,retainedAccount:code,profit:money(result),journalId:entries.length?id:null});
  if(!s.closedThrough || date>s.closedThrough) s.closedThrough=date;
}
function importPurchase(s,p,id) {
  for(const c of rows(p.contacts||[],0)) {
    const key=identifier(c.id);
    requireValue(!s.contacts.some(row=>row.id===key),'Ya existe el contacto que desea importar.');
    saveContact(s,c,key);
  }
  for(const i of rows(p.items||[],0)) {
    const key=identifier(i.id);
    requireValue(!s.items.some(row=>row.id===key),'Ya existe el artículo que desea importar.');
    saveItem(s,i,key);
  }
  requireValue(p.purchase && p.purchase.accessKey && p.purchase.expectedTotal!=null, 'Revise la clave y los totales del XML.');
  return document(s,'purchase',p.purchase,id);
}
function openTill(s,p,id) {
  const date=postingDate(s,p.date),opening=cents(p.opening);
  s.tills??=[];
  const previous=s.tills.at(-1);
  requireValue(!previous || previous.status==='closed','Ya hay una caja abierta.');
  requireValue(!previous || date>=previous.closedOn,'La apertura es anterior al cierre previo.');
  s.tills.push({id,date,opening:money(opening),startJournal:s.journals.length,status:'open'});
}
function openDrawer(s,date) {
  const till=s.tills?.at(-1);
  requireValue(till?.status==='open','Abra la caja antes de registrar esta operación.');
  requireValue(date>=till.date,'La fecha es anterior a la apertura.');
  return till;
}
function posSale(s,p,id) {
  requireValue(p.sale && typeof p.sale==='object','Ingrese los datos de la venta.');
  const date=postingDate(s,p.sale.date),till=openDrawer(s,date),tendered=cents(p.tendered);
  const sale=document(s,'sale',p.sale,id),total=cents(sale.total);
  requireValue(tendered>=total,'El efectivo recibido no cubre el total de la venta.');
  const paymentId=id+':cobro';
  payment(s,{date,documentId:sale.id,amount:sale.total,account:codes.cash,reference:sale.number},paymentId);
  Object.assign(sale,{tillId:till.id,tendered:money(tendered),change:money(tendered-total),paymentId});
}
export function tillBalance(s,till=s.tills?.at(-1)) {
  if(!till) return 0;
  if(till.status==='closed') return till.expected;
  let balance=cents(till.opening);
  for(const j of s.journals.slice(till.startJournal)) {
    for(const l of j.lines) if(l.account===codes.cash) balance=sum(balance,cents(l.debit)-cents(l.credit));
  }
  return money(balance);
}
function closeTill(s,p,id) {
  const date=postingDate(s,p.date),till=openDrawer(s,date),counted=cents(p.counted);
  requireValue(!s.journals.slice(till.startJournal).some(j=>j.date>date && j.lines.some(l=>l.account===codes.cash)),
    'Hay movimientos de caja posteriores a la fecha de cierre.');
  const expected=scaled(tillBalance(s,till),2,'el saldo esperado',-Infinity);
  Object.assign(till,{status:'closed',closedOn:date,closedByCommand:id,endJournal:s.journals.length,expected:money(expected),
    counted:money(counted),variance:money(counted-expected)});
}
export function returnableLines(s,documentId) {
  const doc=lookup(s.documents,documentId,'La factura');
  const notes=(s.creditNotes||[]).filter(n=>n.documentId===doc.id && !n.reversedBy);
  return doc.lines.map((line,index)=>{
    const used=notes.flatMap(n=>n.lines).filter(l=>l.lineIndex===index).reduce((v,l)=>sum(v,scaled(l.qty,6,'la cantidad')),0);
    return {...line,lineIndex:index,returned:used/1e6,remaining:(scaled(line.qty,6,'la cantidad')-used)/1e6};
  });
}
function creditNote(s,data,id) {
  const date=postingDate(s,data.date),doc=openDocument(s,data,date);
  const number=label(data.number,'el número de la nota',70),reason=label(data.reason,'el motivo de la devolución',450);
  const outgoing=doc.type==='sale';
  s.creditNotes??=[];
  requireValue(!s.creditNotes.some(n=>n.documentType===doc.type && n.number.toUpperCase()===number.toUpperCase() &&
    (outgoing||n.contactId===doc.contactId)), 'Ya existe ese número de nota de crédito.');
  const available=returnableLines(s,doc.id), seen=new Set(), entries=[];
  const sourceStock=s.movements.filter(m=>m.sourceId===doc.id);
  let base=0,tax=0;
  const lines=rows(data.lines).map(l=>{
    const index=l.lineIndex;
    requireValue(Number.isInteger(index) && index>=0 && index<available.length && !seen.has(index),'Revise la línea de origen de la devolución.');
    seen.add(index);
    const original=available[index],qty=scaled(l.qty,6,'la cantidad',1),used=scaled(original.returned,6,'la cantidad');
    const originalQty=scaled(original.qty,6,'la cantidad');
    requireValue(qty+used<=originalQty,'La devolución supera la cantidad facturada de '+original.name+'.');
    // Cumulative allocation returns the final cent when a line is returned in several installments.
    const portion=total=>ratio(total,qty+used,originalQty)-ratio(total,used,originalQty);
    const net=portion(cents(original.base)),vat=portion(cents(original.tax));
    base=sum(base,net);tax=sum(tax,vat);
    const stock=original.kind==='stock';
    let cost=0;
    if(outgoing) {
      entries.push({account:stock?codes.sales:codes.services,debit:net});
      if(stock) {
        const movement=sourceStock[doc.lines.slice(0,index).filter(x=>x.kind==='stock').length];
        const originalCost=original.cost??Math.abs(movement.value);
        cost=portion(cents(originalCost));
        stockMove(s,original.itemId,qty,cost,date,id,'saleReturn');
        entries.push({account:codes.stock,debit:cost},{account:codes.cogs,credit:cost});
      }
    } else if(stock) {
      cost=issueCost(s,original.itemId,qty);
      stockMove(s,original.itemId,-qty,-cost,date,id,'purchaseReturn');
      entries.push({account:codes.stock,credit:cost});
      if(cost!==net) entries.push({account:codes.cogs,[cost>net?'debit':'credit']:Math.abs(cost-net)});
    } else entries.push({account:codes.operating,credit:net});
    return {lineIndex:index,itemId:original.itemId,name:original.name,qty:qty/1e6,base:money(net),tax:money(vat),cost:money(cost),total:money(net+vat)};
  });
  const total=sum(base,tax),applied=Math.min(total,cents(doc.balance)),refund=total-applied;
  requireValue(total>0,'La devolución debe tener un valor positivo.');
  entries.push({account:outgoing?codes.vatOut:codes.vatIn,[outgoing?'debit':'credit']:tax});
  entries.push({account:outgoing?codes.customers:codes.vendors,[outgoing?'credit':'debit']:applied});
  if(refund) {
    const alreadyRefunded=s.creditNotes.filter(n=>n.documentId===doc.id&&!n.reversedBy).reduce((v,n)=>sum(v,cents(n.refund)),0);
    requireValue(sum(alreadyRefunded,refund)<=cents(doc.paid), 'Debe reversar o corregir la retención antes de devolver ese importe.');
    const account=getAccount(s,data.account);
    requireValue(cashAccounts.includes(account.code)||account.cashAccount,'Seleccione la cuenta del reembolso.');
    entries.push({account:account.code,[outgoing?'credit':'debit']:refund});
  }
  post(s,id,date,'Nota de crédito '+number+' · '+doc.number,entries,'creditNote');
  settle(doc,'creditApplied',applied);
  s.creditNotes.push({id,date,documentId:doc.id,documentType:doc.type,contactId:doc.contactId,number,reason,
    subtotal:money(base),tax:money(tax),total:money(total),applied:money(applied),refund:money(refund),account:refund?data.account:'',lines});
}
function cheque(s,data,id) {
  const date=postingDate(s,data.date),doc=openDocument(s,data,date);
  const account=getAccount(s,data.account),number=label(data.number,'el número de cheque',50);
  requireValue(account.code===codes.bank||account.cashAccount && account.code!==codes.cash,'Seleccione la cuenta bancaria.');
  const direction=doc.type==='sale'?'received':'issued',bank=label(data.bank,'el banco emisor',120);
  s.cheques??=[];
  requireValue(!s.cheques.some(c=>c.direction===direction && c.number===number && (direction==='issued'?c.account===account.code:
    c.bank.toUpperCase()===bank.toUpperCase() && c.contactId===doc.contactId)), 'Ya se registró este cheque.');
  payment(s,{...data,date,documentId:doc.id,reference:'Cheque '+number+' · '+bank},id);
  s.cheques.push({id,date,documentId:doc.id,contactId:doc.contactId,contactName:doc.contactName,direction,bank,number,account:account.code,amount:money(cents(data.amount))});
}
const handlers={
  profile:(s,p)=>{s.profile=profileFields({...s.profile,...p});},
  contact:saveContact,item:saveItem,account:saveAccount,
  sale:(s,p,id)=>document(s,'sale',p,id),purchase:(s,p,id)=>document(s,'purchase',p,id),
  quote:(s,p,id)=>document(s,'quote',p,id),order:(s,p,id)=>document(s,'order',p,id),
  convert,importPurchase,openTill,posSale,closeTill,creditNote,cheque,payment,withholding,adjustment,journal:manual,reverse,reconcile,closePeriod,closeYear
};
export const availableCommands=Object.freeze(Object.keys(handlers));
export function applyCommand(state,command) {
  requireValue(state && state.version===1 && command && typeof command==='object','Formato de datos inválido.');
  const {type,data}=command,id=identifier(command.id);
  requireValue(Object.hasOwn(handlers,type) && data && typeof data==='object' && !Array.isArray(data),'Operación inválida.');
  requireValue(!state.processed.includes(id),'La operación ya fue registrada.');
  const next=JSON.parse(JSON.stringify(state));
  handlers[type](next,data,id);
  next.processed.push(id);
  return next;
}
export function accountBalances(s,asOf='9999-12-31',from='0001-01-01',excludeYearClose=false) {
  dateOnly(asOf);dateOnly(from);
  requireValue(from<=asOf,'El período es inválido.');
  const amounts=new Map(s.accounts.map(a=>[a.code,{debit:0,credit:0}]));
  for(const j of s.journals) {
    if(j.date>asOf || j.date<from || excludeYearClose && j.sourceType==='closeYear') continue;
    for(const line of j.lines) {
      const a=amounts.get(line.account);
      a.debit=sum(a.debit,cents(line.debit));a.credit=sum(a.credit,cents(line.credit));
    }
  }
  return s.accounts.map(account=>{
    const {debit,credit}=amounts.get(account.code),isDebit=['asset','expense'].includes(account.type);
    const balance=isDebit?debit-credit:credit-debit;
    return {...account,debit:money(debit),credit:money(credit),balance:money(balance),
      debtor:money(Math.max(0,debit-credit)),creditor:money(Math.max(0,credit-debit))};
  }).sort((a,b)=>a.code.localeCompare(b.code,'en',{numeric:true}));
}
function activeOn(record,asOf) {return record.date<=asOf && (!record.reversedOn||record.reversedOn>asOf);}
export function openDocumentsAt(s,asOf='9999-12-31') {
  dateOnly(asOf);
  return s.documents.filter(d=>['sale','purchase'].includes(d.type) && d.date<=asOf && (!d.voidDate||d.voidDate>asOf)).map(d=>{
    const paid=s.payments.filter(p=>p.documentId===d.id && activeOn(p,asOf)).reduce((v,p)=>sum(v,cents(p.amount)),0);
    const withheld=s.withholdings.filter(p=>p.documentId===d.id && activeOn(p,asOf)).reduce((v,p)=>sum(v,cents(p.total)),0);
    const creditApplied=(s.creditNotes||[]).filter(p=>p.documentId===d.id && activeOn(p,asOf)).reduce((v,p)=>sum(v,cents(p.applied)),0);
    const balance=cents(d.total)-paid-withheld-creditApplied;
    return {...d,paid:money(paid),withheld:money(withheld),creditApplied:money(creditApplied),balance:money(balance),
      status:balance===0?'paid':balance===cents(d.total)?'pending':'partial'};
  });
}
export function reports(s,asOf='9999-12-31',from='0001-01-01') {
  const trialBalance=accountBalances(s,asOf,from);
  const cumulative=from==='0001-01-01'?trialBalance:accountBalances(s,asOf);
  const byType=(rows,type)=>rows.filter(r=>r.type===type).reduce((v,r)=>sum(v,scaled(r.balance,2,'el saldo',-Infinity)),0);
  const accountNet=(code)=>cumulative.find(a=>a.code===code)?.balance||0;
  const incomeAccounts=accountBalances(s,asOf,from,true).filter(a=>a.type==='income'||a.type==='expense');
  const income=byType(incomeAccounts,'income'),expenses=byType(incomeAccounts,'expense');
  const result=byType(cumulative,'income')-byType(cumulative,'expense');
  const stock=s.items.filter(i=>i.kind==='stock').map(item=>{
    const {qty,value}=stockPosition(s,item.id,asOf);
    return {itemId:item.id,sku:item.sku,name:item.name,qty:qty/1e6,value:money(value),averageCost:qty?value*10000/qty:0};
  });
  const ledgers=Object.fromEntries(s.accounts.map(a=>[a.code,[]]));
  const sorted=s.journals.filter(j=>j.date<=asOf).sort((a,b)=>a.date.localeCompare(b.date)||a.number-b.number);
  const running=new Map();
  let sales=0,purchases=0;
  for(const j of sorted) {
    const original=j.sourceType==='reverse'?s.journals.find(row=>row.id===j.sourceId):j;
    const doc=['sale','purchase'].includes(original?.sourceType)?s.documents.find(d=>d.id===original.sourceId):null;
    if(doc && j.date>=from) {
      const amount=cents(doc.total)*(j.sourceType==='reverse'?-1:1);
      if(doc.type==='sale') sales=sum(sales,amount); else purchases=sum(purchases,amount);
    }
    if(original?.sourceType==='creditNote' && j.date>=from) {
      const note=lookup(s.creditNotes,original.sourceId);
      const amount=cents(note.total)*(j.sourceType==='reverse'?1:-1);
      if(note.documentType==='sale') sales=sum(sales,amount); else purchases=sum(purchases,amount);
    }
    for(const line of j.lines) {
      const balance=sum(running.get(line.account)||0,cents(line.debit)-cents(line.credit));
      running.set(line.account,balance);
      if(j.date>=from) ledgers[line.account].push({id:j.id,number:j.number,date:j.date,memo:j.memo,...line,balance:money(balance)});
    }
  }
  return {trialBalance,incomeAccounts,ledgers,inventory:stock,income:money(income),expenses:money(expenses),profit:money(income-expenses),openProfit:money(result),
    sales:money(sales),purchases:money(purchases),assets:money(byType(cumulative,'asset')),liabilities:money(byType(cumulative,'liability')),
    equity:money(byType(cumulative,'equity')+result),receivables:accountNet(codes.customers),payables:accountNet(codes.vendors),
    vatOutput:accountNet(codes.vatOut),vatInput:accountNet(codes.vatIn)};
}
