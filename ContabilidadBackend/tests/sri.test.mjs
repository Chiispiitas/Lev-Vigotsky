import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {invoiceKey,validateInvoice} from '../src/sri-xml.mjs';
import {fiscalOperation,checkSriServices} from '../src/sri.mjs';

const fixture=name=>readFileSync(new URL('./fixtures/'+name,import.meta.url),'utf8');
const doc=JSON.parse(fixture('sri-sale.json')), xml=fixture('sri-signed.xml');
const key=await invoiceKey(doc,'1');
const soap=(operation,body)=>'<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><w:'+operation+
  'Response xmlns:w="http://ec.gob.sri.ws.'+(operation==='validarComprobante'?'recepcion':'autorizacion')+'">'+body+'</w:'+operation+'Response></s:Body></s:Envelope>';
const reception=soap('validarComprobante','<RespuestaRecepcionComprobante><estado>RECIBIDA</estado></RespuestaRecepcionComprobante>');
function authorization(signed=xml) {
  return soap('autorizacionComprobante','<RespuestaAutorizacionComprobante><claveAccesoConsultada>'+key+'</claveAccesoConsultada><numeroComprobantes>1</numeroComprobantes><autorizaciones><autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>'+key+'</numeroAutorizacion><fechaAutorizacion>2026-12-02T09:00:00-05:00</fechaAutorizacion><ambiente>PRUEBAS</ambiente><comprobante><![CDATA['+signed+']]></comprobante><mensajes/></autorizacion></autorizaciones></RespuestaAutorizacionComprobante>');
}
function setup() {
  const rows=new Map(),calls=[];
  const db={
    async get(_,id){return rows.get(id);},
    async insert(_,row){if(rows.has(row._id))throw Error('duplicate');rows.set(row._id,row);},
    async list(_,filter){return [...rows.values()].filter(r=>r.scope===filter.scope && r.kind===filter.kind).sort((a,b)=>b.sequence-a.sequence).slice(0,1);}
  };
  let answer=authorization();
  const transport=async(url,options)=>{
    calls.push({url,...options});
    if(answer===null) throw Error('Unavailable');
    return new Response(url.includes('Recepcion')?reception:answer);
  };
  const run=(action,extras={},time=1000)=>fiscalOperation(db,{documents:[doc]},'owned',{action,documentId:doc.id,environment:'1',...extras},time,transport);
  return {run,calls,setAnswer(value){answer=value;}};
}
const submit={signedXml:xml,confirmed:true};

test('invoice fields, original document ID and exact amounts are bound to signed XML',async()=>{
  validateInvoice(xml,doc,'1',key);
  for(const bad of [xml.replace('>23.00</importeTotal>','>24.00</importeTotal>'),xml.replace('>Cuaderno<','>Otro<'),
    xml.replace('<ds:SignatureValue>','<ds:SignatureValue id="comprobante">'),xml.replace('URI="#comprobante"','URI="#otro"'),
    xml.replace('<factura ','<!DOCTYPE factura><factura '),xml.replace('9999999999999','8888888888888'),
    xml.replace('>001</estab>','>002</estab>'),xml.replace('>2.000000</cantidad>','>3.000000</cantidad>'),
    xml.replace('>0000000000001</ruc>','>0000000000002</ruc>')]) assert.throws(()=>validateInvoice(bad,doc,'1',key));
  assert.throws(()=>validateInvoice(xml,doc,'2',key));
  const other=await invoiceKey({...doc,id:'other'},'1');
  assert.throws(()=>validateInvoice(xml,doc,'1',other));
});
test('concurrent submits reserve once, matching official authorization is downloadable and durable',async()=>{
  const {run,calls}=setup();
  assert.equal((await run('sriReceipt')).status,'SIN_ENVIO');
  await assert.rejects(run('sriSubmit',{signedXml:xml}),{status:400});
  const responses=await Promise.all([run('sriSubmit',submit),run('sriSubmit',submit)]);
  assert.ok(responses.some(r=>r.status==='RECIBIDA'));
  assert.equal(calls.length,1);assert.match(calls[0].url,/^https:\/\/celcer\.sri\.gob\.ec\//);
  assert.equal(Buffer.from(calls[0].body.match(/<xml>([^<]+)<\/xml>/)[1],'base64').toString('utf8'),xml);
  assert.equal((await run('sriSubmit',submit)).status,'RECIBIDA');assert.equal(calls.length,1);
  assert.equal((await run('sriStatus',{},3000)).status,'AUTORIZADO');assert.equal(calls.length,2);
  const saved=await run('sriReceipt');
  assert.equal(saved.authorizationNumber,key);assert.match(saved.authorizationXml,/<autorizacion>/);
  assert.deepEqual(await run('sriStatus'),saved);assert.equal(calls.length,2);
});
test('interrupted reception never auto-resubmits, unconfirmed and mismatched responses do not authorize',async()=>{
  const {run,calls,setAnswer}=setup();
  setAnswer(null);
  assert.equal((await run('sriSubmit',submit)).status,'INCIERTO');
  assert.equal((await run('sriSubmit',submit)).status,'INCIERTO');assert.equal(calls.length,1);
  await assert.rejects(run('sriSubmit',{...submit,retry:true},90000),{status:409});
  setAnswer(authorization(xml.replace('>20.00</totalSinImpuestos>','>19.00</totalSinImpuestos>')));
  await assert.rejects(run('sriStatus',{},90000),{status:502});
  assert.equal((await run('sriReceipt')).status,'INCIERTO');
  setAnswer(soap('autorizacionComprobante','<RespuestaAutorizacionComprobante><claveAccesoConsultada>'+key+'</claveAccesoConsultada><numeroComprobantes>0</numeroComprobantes></RespuestaAutorizacionComprobante>'));
  assert.equal((await run('sriStatus',{},90001)).status,'PENDIENTE');
  assert.equal((await run('sriSubmit',{...submit,retry:true},90003)).status,'RECIBIDA');
});
test('service availability only reads the four official WSDL files',async()=>{
  const {services}=await checkSriServices(async (url,options)=>{
    assert.match(url,/^https:\/\/cel(cer)?\.sri\.gob\.ec\/comprobantes-electronicos-ws\/(Recepcion|Autorizacion)ComprobantesOffline\?wsdl$/);
    assert.equal(options.method,'GET');return new Response('http://schemas.xmlsoap.org/wsdl/ validarComprobante autorizacionComprobante');
  });
  assert.ok(services.length===4 && services.every(s=>s.reachable));
});
