import test from "node:test";
import assert from "node:assert/strict";
import {createCompany,applyCommand,reports,remainingOrderLines,tillBalance} from "../Contabilidad/engine.js";
import {commercialReport,parseItemRows} from "../Contabilidad/commerce.js";

const date="2026-10-01";
function fixture(){
  let company=createCompany({name:"Empresa de pruebas"});
  const post=(type,id,data)=>company=applyCommand(company,{type,id,data});
  post("contact","supplier",{name:"Proveedor",kind:"supplier"});
  post("contact","a",{name:"Cliente A",kind:"customer",seller:"María",priceLevel:2});
  post("contact","b",{name:"Cliente B",kind:"customer"});
  post("item","item",{sku:"UN-01",name:"Unidad",kind:"stock",taxRate:15,price:14,price2:12,minimum:5});
  return {get c(){return company;},post,doc:id=>company.documents.find(d=>d.id===id)};
}
const orderData=(number,discount=0)=>({contactId:"supplier",number,date,lines:[{itemId:"item",qty:7,price:10,discount}]});
const sale=(number,overrides={})=>({contactId:"a",date,number,lines:[{itemId:"item",qty:1}],...overrides});
test("supplier quotation, editable purchase order, partial receipt, rounding and reversal",()=>{
  const f=fixture(), b=f.post;
  b("request","rfq",orderData("CP-1"));b("convert","order",{documentId:"rfq",number:"OC-1",date});
  assert.equal(f.c.journals.length,0);assert.equal(f.doc("rfq").convertedTo,"order");
  b("reviseDraft","rev",{...orderData("OC-2",0.03),documentId:"order"});assert.equal(f.doc("order").originId,"rfq");
  const receive=(id,units,price=10)=>b("receiveOrder",id,{documentId:"order",number:id,date,lines:[{index:0,qty:units,price}]});
  receive("first",2,11);
  assert.equal(f.doc("order").status,"receiving");assert.equal(f.doc("first").lines[0].discount,.01);
  assert.throws(()=>receive("over",6));assert.throws(()=>b("reviseDraft","no",{...orderData("OC-3"),documentId:"order"}));
  receive("second",5);assert.equal(f.doc("order").status,"converted");
  assert.deepEqual([f.doc("second").lines[0].discount,reports(f.c).inventory[0].value],[.02,71.97]);
  b("reverse","reverse",{date,journalId:"second",reason:"Cantidad incorrecta"});
  assert.deepEqual([f.doc("order").status,remainingOrderLines(f.c,f.doc("order"))[0].remaining],["receiving",5]);
  receive("replacement",5);assert.equal(f.doc("order").status,"converted");
});
test("batch invoices are atomic, repeatable and linked to a reusable estimate",()=>{
  const f=fixture(), b=f.post;
  b("purchase","p",orderData("C1"));b("quote","q",sale("PF-1"));
  const batch={date,quoteId:"q",firstNumber:"FV-099",contacts:["a","b"]};
  b("batchSales","monthly",batch);
  assert.deepEqual(f.c.documents.slice(-2).map(d=>[d.number,d.contactId,d.total,d.templateId]),[["FV-099","a",13.8,"q"],["FV-100","b",13.8,"q"]]);
  assert.equal(f.c.invoiceBatches[0].contacts.length,2);assert.equal(f.doc("q").status,"open");
  const prior=JSON.stringify(f.c);
  assert.throws(()=>b("batchSales","collision",{...batch,firstNumber:"FV-098"}));
  assert.equal(JSON.stringify(f.c),prior);
  assert.throws(()=>b("batchSales","monthly",batch),/ya fue registrada/);assert.equal(f.c.invoiceBatches.length,1);
  b("cancelDraft","cq",{date,documentId:"q",reason:"Lista cerrada"});
  assert.throws(()=>b("batchSales","blocked",{...batch,firstNumber:"FV-101"}));
});
test("linked accounts post independently and a damaged return leaves stock and cost unchanged",()=>{
  const f=fixture(),b=f.post;
  for(const [code,type] of [["1.2.30","asset"],["1.2.40","asset"],["2.2.80","liability"],["4.7","income"],["5.7","expense"]])
    b("account","a"+code,{code,type,name:code});
  b("contact","update-a",{id:"a",name:"Cliente A",kind:"customer",arAccount:"1.2.30"});
  b("contact","update-s",{id:"supplier",name:"Proveedor",kind:"supplier",apAccount:"2.2.80"});
  b("item","update-i",{id:"item",sku:"UN-01",name:"Unidad",kind:"stock",price:14,taxRate:15,stockAccount:"1.2.40",incomeAccount:"4.7",expenseAccount:"5.7"});
  b("purchase","p",orderData("P1"));b("sale","s",sale("F1"));
  const lines=id=>Object.fromEntries(f.c.journals.find(j=>j.id===id).lines.map(l=>[l.account,l.debit-l.credit]));
  assert.equal(lines("s")["1.2.30"],13.8);assert.equal(lines("s")["5.7"],10);assert.equal(lines("p")["2.2.80"],-80.5);
  b("contact","changed",{id:"a",name:"Cliente A",kind:"customer",arAccount:""});
  b("payment","settle",{date,documentId:"s",reference:"Efectivo",amount:13.8,account:"1.1.01"});
  assert.equal(lines("settle")["1.2.30"],-13.8);
  const stock=reports(f.c).inventory[0];
  b("creditNote","return",{date,documentId:"s",number:"NC1",reason:"Avería",account:"1.1.01",lines:[{lineIndex:0,qty:1,restock:false}]});
  assert.deepEqual(reports(f.c).inventory[0],stock);assert.equal(lines("return")["4.7"],12);
  assert.throws(()=>b("archiveMaster","archive",{kind:"item",recordId:"item",archived:true}),/existencias/);
  assert.throws(()=>b("archiveMaster","archive-s",{kind:"contact",recordId:"supplier",archived:true}),/saldos/);
  b("archiveMaster","archive-a",{kind:"contact",recordId:"a",archived:true});
  assert.throws(()=>b("sale","archived",sale("F2")),/archivado/);
});
test("register supports check, card, transfer and cash while only cash changes the drawer",()=>{
  const f=fixture(),b=f.post;b("purchase","p",orderData("P1"));
  b("openTill","t",{date,opening:20,cashier:"Cajera"});
  for(const method of ["cheque","card","transfer","cash"])
    b("posSale",method,{sale:sale("PV-"+method),method,reference:"ref-"+method,bank:"Banco emisor",tendered:15});
  assert.equal(f.c.cheques.length,1);assert.equal(f.c.cheques[0].bank,"Banco emisor");
  assert.equal(f.doc("cash").change,1.2);assert.equal(tillBalance(f.c),33.8);
  b("closeTill","end",{date,counted:33.8});assert.equal(f.c.tills[0].variance,0);
});
test("report dates post returns and reversals in the correct period and import preserves zero values",()=>{
  const f=fixture(),b=f.post;b("purchase","p",orderData("P1"));b("sale","s",sale("F1"));
  b("creditNote","return",{documentId:"s",date:"2026-10-15",number:"NC",reason:"Daño",lines:[{lineIndex:0,qty:.5,restock:false}]});
  b("reverse","reverse",{journalId:"return",date:"2026-10-25",reason:"Corrección"});
  const result=(from,to)=>commercialReport(f.c,"sale",{report:"seller",from,to}).rows[0];
  assert.deepEqual(result("2026-10-01","2026-10-10"),["María",1,12,1.8,13.8]);
  assert.deepEqual(result("2026-10-15","2026-10-20"),["María",-.5,-6,-.9,-6.9]);
  assert.deepEqual(result("2026-10-01","2026-10-31"),["María",1,12,1.8,13.8]);
  assert.deepEqual(parseItemRows("Código;Cantidad;Precio;Descuento;IVA\r\nUN-01;1,5;0;0;0",f.c),[{itemId:"item",qty:"1.5",price:"0",discount:"0",taxRate:"0"}]);
  assert.throws(()=>parseItemRows("desconocido\t1",f.c));
  assert.deepEqual(commercialReport(f.c,"inventory",{report:"minimum",to:date}).rows,[]);
});

test("item photos survive reload and edits, stay out of invoice snapshots, and can be removed",()=>{
  const f=fixture(),b=f.post;
  const image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  b("itemPhoto","photo",{itemId:"item",image});
  assert.equal(JSON.parse(JSON.stringify(f.c)).items[0].photo,image);
  b("item","edit",{...f.c.items[0],name:"Nuevo nombre"});assert.equal(f.c.items[0].photo,image);
  b("purchase","p",orderData("P"));
  assert.equal(JSON.stringify(f.doc("p")).includes("data:image"),false);
  for(const bad of ["data:image/svg+xml,...",image+"A".repeat(17000)])assert.throws(()=>b("itemPhoto","bad",{itemId:"item",image:bad}));
  b("itemPhoto","remove",{itemId:"item",image:""});assert.equal(f.c.items[0].photo,undefined);
});
