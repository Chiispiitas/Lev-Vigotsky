import test from 'node:test';
import assert from 'node:assert/strict';
import {createCompany,applyCommand,reports,openDocumentsAt,tillBalance} from '../Contabilidad/engine.js';

const date='2026-09-10';
function books(){
  let state=createCompany({name:'Pruebas de contabilidad'});
  return { get state(){return state;}, post(type,id,data){state=applyCommand(state,{type,id,data}); return state;} };
}
function fixture(){
  const b=books();
  b.post('contact','party',{name:'Tercero',kind:'both'});
  b.post('item','item',{name:'Artículo',kind:'stock',sku:'A1',taxRate:15,price:10});
  return b;
}
const doc=(number,qty,price,other={})=>({date,number,contactId:'party',lines:[{itemId:'item',qty,price}],...other});
test('credit purchase, weighted average cost, IVA, receipts and a reconciled bank account balance',()=>{
  const b=fixture();
  b.post('purchase','a',doc('C1',2,5));
  b.post('purchase','b',doc('C2',1,8));
  b.post('sale','c',doc('V1',2,10));
  let r=reports(b.state);
  assert.deepEqual([r.inventory[0].qty,r.inventory[0].value,r.profit,r.vatOutput,r.vatInput],[1,6,8,3,2.7]);
  assert.equal(r.receivables,23); assert.equal(r.payables,20.7);
  b.post('payment','cash',{date,documentId:'c',account:'1.1.02',amount:5.25,reference:'Transferencia'});
  b.post('withholding','ret',{date,documentId:'c',number:'R1',lines:[{kind:'iva',code:'IVA',base:3,rate:30}]});
  assert.equal(b.state.documents.at(-1).balance,16.85);
  b.post('reconcile','rec',{date,account:'1.1.02',statementBalance:5.25,lines:['cash']});
  assert.throws(()=>b.post('reconcile','rec2',{date:'2026-10-01',account:'1.1.02',statementBalance:10.50,lines:['cash']}));
  assert.throws(()=>b.post('payment','late',{date,documentId:'c',account:'1.1.02',amount:1}));
  b.post('reverse','unpay',{date:'2026-10-01',journalId:'cash',reason:'Corrección del cobro'});
  assert.equal(openDocumentsAt(b.state,date).at(-1).balance,16.85);
  assert.equal(openDocumentsAt(b.state,'2026-10-01').at(-1).balance,22.10);
  r=reports(b.state);
  assert.equal(Math.round(r.assets*100),Math.round((r.liabilities+r.equity)*100));
});
test('negative stock, overpayment, duplicate invoice, bad date and period locks leave no partial writes',()=>{
  const b=fixture();
  b.post('purchase','a',doc('1',2,5));
  const saved=JSON.stringify(b.state);
  assert.throws(()=>b.post('sale','b',doc('1',3,10)));
  assert.throws(()=>b.post('purchase','c',doc('1',3,10)));
  assert.throws(()=>b.post('payment','p',{date,documentId:'a',amount:99,account:'1.1.01'}));
  assert.throws(()=>b.post('purchase','d',doc('2',1,1,{date:'2026-02-30'})));
  assert.equal(JSON.stringify(b.state),saved);
  b.post('closePeriod','lock',{date});
  assert.throws(()=>b.post('reverse','r',{date,journalId:'a',reason:'Corrección'}));
  b.post('reverse','r',{date:'2026-09-11',journalId:'a',reason:'Corrección'});
  assert.equal(reports(b.state,date).inventory[0].value,10);
  assert.equal(reports(b.state,'2026-09-11').payables,0);
});
test('stock reversals restore original cost and enforce sequence for later consumed stock',()=>{
  const b=fixture();
  b.post('purchase','p',doc('1',3,0.333333));
  b.post('sale','s',doc('2',2,1));
  assert.equal(reports(b.state).inventory[0].value,0.33);
  assert.throws(()=>b.post('reverse','outoforder',{date,journalId:'p',reason:'Reverso'}));
  b.post('reverse','s-x',{date,journalId:'s',reason:'Reverso'});
  b.post('reverse','p-x',{date,journalId:'p',reason:'Reverso'});
  assert.deepEqual([reports(b.state).inventory[0].value,reports(b.state).inventory[0].qty],[0,0]);
  assert.equal(reports(b.state).sales,0); assert.equal(reports(b.state).purchases,0);
});
test('quotes, orders and conversions only post once and preserve snapshot data',()=>{
  const b=fixture();
  b.post('order','o',doc('ORD1',4,7.5));
  assert.equal(b.state.journals.length,0);
  b.post('convert','p',{documentId:'o',date,number:'C1'});
  assert.equal(reports(b.state).payables,34.5);
  assert.throws(()=>b.post('convert','p2',{documentId:'o',date,number:'C2'}));
  b.post('contact','edit',{id:'party',name:'Nombre actualizado',kind:'both'});
  assert.equal(b.state.documents[1].contactName,'Tercero');
});
test('import atomically creates master data, ties recorded totals to XML, and rejects reuse of an access key',()=>{
  const b=books();
  const contacts=[{id:'party',kind:'supplier',name:'Proveedor'}],items=[{id:'item',sku:'S',name:'Servicio',kind:'service',taxRate:15,price:10}];
  const purchase=doc('C1',1.000001,10,{accessKey:'1'.repeat(49),expectedSubtotal:10,expectedTax:1.50,expectedTotal:11.5});
  assert.throws(()=>b.post('importPurchase','bad',{contacts,items,purchase:{...purchase,expectedTotal:11.51}}));
  assert.equal(b.state.contacts.length,0);
  b.post('importPurchase','ok',{contacts,items,purchase});
  assert.throws(()=>b.post('purchase','copy',{...purchase,number:'C2'}));
  assert.equal(reports(b.state).expenses,10);
});
test('posted currency amounts round once at line level and keep combined tax and net balanced',()=>{
  const b=fixture();
  b.post('purchase','p',doc('P',0.012345,123.456789));
  const d=b.state.documents[0];
  assert.deepEqual([d.subtotal,d.tax,d.total],[1.52,.23,1.75]);
  assert.equal(reports(b.state).inventory[0].qty,0.012345);
  assert.throws(()=>b.post('journal','unbalanced',{date,memo:'Descuadre',lines:[{account:'1.1.01',debit:10},{account:'3.1.01',credit:9.99}]}));
  b.post('journal','opening',{date,memo:'Aporte',lines:[{account:'1.1.01',debit:10},{account:'3.1.01',credit:10}]});
  assert.throws(()=>b.post('journal','drift',{date,memo:'Sin auxiliar',lines:[{account:'1.1.04',debit:10},{account:'3.1.01',credit:10}]}));
});
test('point of sale distinguishes tender, change and revenue, posts atomically and freezes the drawer count',()=>{
  const b=fixture();
  b.post('purchase','p',doc('C',3,4));
  assert.throws(()=>b.post('posSale','wrong',{sale:doc('P1',1,10),tendered:20}));
  delete b.state.tills; // books that predate cash drawer tracking
  b.post('openTill','drawer',{date,opening:50});
  const existing=b.state.journals.length;
  assert.throws(()=>b.post('posSale','short',{sale:doc('P1',1,10),tendered:11.49}));
  assert.equal(b.state.journals.length,existing);
  b.post('posSale','sale',{sale:doc('P1',1,10),tendered:20});
  const sale=b.state.documents.at(-1);
  assert.deepEqual([sale.total,sale.balance,sale.tendered,sale.change,tillBalance(b.state)],[11.5,0,20,8.5,61.5]);
  assert.equal(b.state.journals.length,existing+2);
  b.post('payment','disbursement',{date,documentId:'p',amount:3,account:'1.1.01'});
  b.post('closeTill','z',{date,counted:58});
  assert.deepEqual([b.state.tills[0].expected,b.state.tills[0].variance],[58.5,-.5]);
  b.post('openTill','drawer2',{date,opening:58});
  b.post('reverse','refund',{date,journalId:sale.paymentId,reason:'Devolución de efectivo'});
  assert.equal(tillBalance(b.state),46.5);
  assert.equal(tillBalance(b.state,b.state.tills[0]),58.5);
});
test('partial credit notes restore original cost and tax, apply open balance, refund the excess and reverse cleanly',()=>{
  const b=fixture();
  b.post('purchase','p',doc('P1',3,1));
  b.post('sale','s',doc('S1',3,3.333333));
  b.post('payment','pay',{date,documentId:'s',account:'1.1.02',amount:10});
  b.post('creditNote','n1',{date,documentId:'s',number:'N1',reason:'Devolución parcial',account:'1.1.01',lines:[{lineIndex:0,qty:1}]});
  const n=b.state.creditNotes[0];
  assert.deepEqual([n.subtotal,n.tax,n.total,n.applied,n.refund],[3.33,.5,3.83,1.5,2.33]);
  assert.equal(openDocumentsAt(b.state,date)[1].balance,0);
  const r=reports(b.state);
  assert.deepEqual([r.sales,r.vatOutput,r.inventory[0].qty,r.inventory[0].value,r.profit],[7.67,1,1,1,4.67]);
  assert.throws(()=>b.post('reverse','bad',{date,journalId:'pay',reason:'Corrección'}));
  b.post('creditNote','n2',{date,documentId:'s',number:'N2',reason:'Saldo',account:'1.1.01',lines:[{lineIndex:0,qty:2}]});
  assert.equal(reports(b.state).sales,0);
  assert.equal(reports(b.state).income,0);
  assert.throws(()=>b.post('creditNote','n3',{date,documentId:'s',number:'N3',reason:'Saldo',lines:[{lineIndex:0,qty:1}]}));
  b.post('reverse','r2',{date,journalId:'n2',reason:'Corrección'});
  b.post('reverse','r1',{date,journalId:'n1',reason:'Corrección'});
  assert.deepEqual([reports(b.state).sales,reports(b.state).vatOutput,reports(b.state).inventory[0].qty,reports(b.state).receivables],[11.5,1.5,0,1.5]);
});
test('supplier return at a different current average preserves inventory value, vendor credit and balance sheet',()=>{
  const b=fixture();
  b.post('purchase','cheap',doc('P1',2,3));
  b.post('purchase','expensive',doc('P2',2,7));
  b.post('creditNote','ret',{date,documentId:'cheap',number:'N',reason:'Defecto',lines:[{lineIndex:0,qty:1}]});
  const r=reports(b.state);
  assert.deepEqual([r.inventory[0].qty,r.inventory[0].value,r.expenses,r.payables],[3,15,2,19.55]);
  assert.equal(Math.round(r.assets*100),Math.round((r.liabilities+r.equity)*100));
});
test('cheques settle the related invoice once, join statement reconciliation and track reversals',()=>{
  const b=fixture();
  b.post('purchase','p',doc('P1',1,10));
  b.post('cheque','ch',{date,documentId:'p',number:'113',bank:'Banco',account:'1.1.02',amount:5.25});
  assert.equal(reports(b.state).payables,6.25);
  assert.throws(()=>b.post('cheque','dup',{date,documentId:'p',number:'113',bank:'Banco',account:'1.1.02',amount:1}));
  b.post('reconcile','rec',{date,account:'1.1.02',lines:['ch'],statementBalance:-5.25});
  b.post('reverse','rev',{date:'2026-09-11',journalId:'ch',reason:'Anulado'});
  assert.equal(b.state.cheques[0].reversedBy,'rev');
  assert.equal(reports(b.state).payables,11.5);
});
test('annual close transfers the result once, freezes postings and preserves the historical income statement',()=>{
  const b=fixture();
  b.post('purchase','p',doc('1',2,5));
  b.post('sale','s',doc('2',1,8));
  const cutoff='2026-12-31',first='2026-01-01';
  b.post('closePeriod','month12',{date:cutoff});
  b.post('closeYear','annual',{date:cutoff});
  const r=reports(b.state,cutoff,first);
  assert.deepEqual([r.income,r.expenses,r.profit,r.openProfit,r.equity],[8,5,3,0,3]);
  assert.equal(r.trialBalance.find(a=>a.code==='3.2.01').balance,3);
  assert.ok(r.trialBalance.filter(a=>['income','expense'].includes(a.type)).every(a=>a.balance===0));
  assert.equal(reports(b.state,'2026-12-30').openProfit,3);
  assert.throws(()=>b.post('closeYear','dup',{date:cutoff}));
  assert.throws(()=>b.post('reverse','unclose',{date:'2027-01-01',journalId:'annual',reason:'Intento'}));
  b.post('sale','s2',doc('3',1,2,{date:'2027-01-05'}));
  const year2=reports(b.state,'2027-12-31','2027-01-01');
  assert.deepEqual([year2.income,year2.expenses,year2.profit,year2.openProfit,year2.equity],[2,5,-3,-3,0]);
  b.post('closeYear','annual2',{date:'2027-12-31'});
  assert.equal(reports(b.state).trialBalance.find(a=>a.code==='3.2.01').balance,0);
});
