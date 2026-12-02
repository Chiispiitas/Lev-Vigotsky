import { RequestError } from './errors.mjs';
import { invoiceKey, validateInvoice, parseReply } from './sri-xml.mjs';

const table = 'AccountingFiscal';
const enc = new TextEncoder();
const fixedHosts = {1:'celcer.sri.gob.ec',2:'cel.sri.gob.ec'};
const services = {
  reception:{service:'Recepcion', ns:'recepcion', operation:'validarComprobante', parameter:'xml'},
  authorization:{service:'Autorizacion', ns:'autorizacion', operation:'autorizacionComprobante', parameter:'claveAccesoComprobante'},
};
const urlFor = (environment, service) => 'https://' + fixedHosts[environment] + '/comprobantes-electronicos-ws/' + service + 'ComprobantesOffline';

async function hash(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(value)));
  return Array.from(bytes, b=>b.toString(16).padStart(2,'0')).join('');
}
function asBase64(xml) {
  const bytes = enc.encode(xml);
  let binary = '';
  for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
async function boundedText(response,cap) {
  // Wix hosting may supply the Node fetch implementation instead of a Web stream.
  if (!response.body) throw Error('Respuesta vacía');
  if (typeof response.body.getReader !== 'function') {
    const decoder = new TextDecoder(); let bytes = 0, value = '';
    for await (const part of response.body) {
      bytes += part.length;
      if (bytes > cap) throw Error('Respuesta demasiado grande');
      value += decoder.decode(part,{stream:true});
    }
    return value + decoder.decode();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder(); let size=0, result='';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) return result + decoder.decode();
    size += chunk.value.length;
    if (size>cap) { await reader.cancel(); throw Error('Respuesta demasiado grande'); }
    result += decoder.decode(chunk.value,{stream:true});
  }
}
async function fetchText(url,options,request,timeout=12000) {
  const controller = new AbortController(), timer = setTimeout(()=>controller.abort(),timeout);
  try {
    const response = await request(url,{...options,redirect:'error',signal:controller.signal});
    if (!response.ok) throw Error('SRI HTTP '+response.status);
    return await boundedText(response,700000);
  } finally { clearTimeout(timer); }
}
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function readService(url,options,request) {
  try { return await fetchText(url,options,request,6500); }
  catch {
    await pause(350);
    return fetchText(url,options,request,6500);
  }
}
async function soapCall(environment, operation, parameter, request) {
  const {service,ns,operation:method,parameter:name} = services[operation];
  const body = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:w="http://ec.gob.sri.ws.' + ns + '">' +
    '<s:Body><w:' + method + '><' + name + '>' + parameter + '</' + name + '></w:' + method + '></s:Body></s:Envelope>';
  const options = {method:'POST',headers:{'Content-Type':'text/xml; charset=UTF-8',SOAPAction:'""'},body};
  return operation === 'authorization' ? readService(urlFor(environment,service),options,request) :
    fetchText(urlFor(environment,service),options,request);
}
export async function checkSriServices(request=fetch) {
  const results = await Promise.all(Object.keys(fixedHosts).flatMap((environment,i) => Object.entries(services).map(async ([operation, config],j)=>{
    try {
      await pause((i + 2*j) * 220);
      const definition = await readService(urlFor(environment,config.service)+'?wsdl',{method:'GET'},request);
      const reachable = definition.includes('http://schemas.xmlsoap.org/wsdl/') && definition.includes(config.operation);
      return reachable ? {environment,operation,reachable} : {environment,operation,reachable,reason:'La respuesta no contiene el WSDL del SRI.'};
    } catch (error) {
      return {environment,operation,reachable:false,reason:String(error?.cause?.code || error?.message || 'Sin respuesta').slice(0,120)};
    }
  })));
  return {services:results};
}

const keyOf = async (scope,suffix) => (await hash(scope+':'+suffix)).slice(0,32);

// Immutable claims serialize outgoing transmissions, even when two tabs hit send together.
async function append(db,scope,suffix,fields) {
  const id = await keyOf(scope,suffix);
  const row = {_id:id,scope,...fields};
  try { await db.insert(table,row); return {created:true,row}; }
  catch (error) {
    const winner = await db.get(table,id);
    if (!winner) throw error;
    return {created:false,row:winner};
  }
}
const find = (db,scope,suffix) => keyOf(scope,suffix).then(id=>db.get(table,id));
async function latest(db,scope,kind) {
  const [row] = await db.list(table,{scope,kind},[{fieldName:'sequence',order:'DESC'}],1);
  return row;
}

async function history(db,scope,time) {
  const authorized = await find(db,scope,'authorized');
  if (authorized) return {receipt:authorized.receipt};
  const claim = await latest(db,scope,'attempt');
  const status = await latest(db,scope,'consultation');
  const response = claim && await find(db,scope,'reply:'+claim.sequence);
  const recentStatus = status && (!claim || status.checkedAt >= claim.startedAt);
  const reception = response?.receipt;
  const pendingKeepsRejection = status?.receipt.status === 'PENDIENTE' && reception?.status === 'DEVUELTA';
  let receipt;
  if (recentStatus && !pendingKeepsRejection) receipt = status.receipt;
  else if (reception) receipt = reception;
  else if (claim) receipt = {status:time-claim.startedAt>20000?'INCIERTO':'ENVIANDO',messages:[]};
  else receipt = {status:'SIN_ENVIO',messages:[]};
  return {claim,status,reception,receipt};
}

export async function fiscalOperation(db,company,companyId,body,time,request=fetch) {
  const {environment,documentId,action} = body;
  const doc = company.documents.find(d=>d.id === documentId && d.type === 'sale' && !d.auxiliary);
  if (!doc) throw new RequestError(404,'No se encontró la venta.');
  const accessKey = await invoiceKey(doc,environment), scope = (await hash(companyId+':'+accessKey)).slice(0,32);
  const base = {documentId,environment,accessKey};
  const current = await history(db,scope,time);
  if (action === 'sriReceipt' || current.receipt.status === 'AUTORIZADO') return {...base,...current.receipt};
  if (action === 'sriStatus') {
    let receipt;
    try {
      const xml = await soapCall(environment,'authorization',accessKey,request);
      receipt = parseReply(xml,'authorization',doc,environment,accessKey);
    } catch {
      throw new RequestError(502,'No se pudo confirmar la autorización en el SRI. Vuelva a consultar o revise SRI en Línea.');
    }
    if (receipt.status === 'AUTORIZADO') {
      const saved = await append(db,scope,'authorized',{kind:'authorization',receipt});
      return {...base,...saved.row.receipt};
    }
    // One recorded observation per 10-second window keeps repeated polling bounded.
    const sequence = Math.floor(time/10000);
    await append(db,scope,'poll:'+sequence,{kind:'consultation',sequence,checkedAt:time,receipt});
    return {...base,...(await history(db,scope,time)).receipt};
  }
  if (doc.status === 'void' || doc.voidDate || body.confirmed !== true)
    throw new RequestError(400,'Confirme expresamente el envío de una venta vigente.');
  validateInvoice(body.signedXml,doc,environment,accessKey);
  const documentHash = await hash(body.signedXml);
  const prior = current.claim;
  if (prior) {
    if (body.retry !== true) {
      if (prior.documentHash === documentHash) return {...base,...current.receipt};
      throw new RequestError(409,'Ya existe un envío para esta factura. Consulte su estado antes de corregirla.');
    }
    const checked = current.status && current.status.checkedAt >= prior.startedAt;
    const rejected = current.receipt.status === 'DEVUELTA' || current.receipt.status === 'NO AUTORIZADO';
    const absent = checked && current.status.receipt.status === 'PENDIENTE';
    if ((!rejected && !absent) || time-prior.startedAt<60000)
      throw new RequestError(409,'Consulte la autorización y espere al menos un minuto antes de reenviar.');
  }
  const sequence = (prior?.sequence || 0) + 1;
  const claim = await append(db,scope,'attempt:'+sequence,{kind:'attempt',sequence,startedAt:time,documentHash});
  if (!claim.created) return {...base,...(await history(db,scope,time)).receipt};
  let receipt;
  try {
    const xml = await soapCall(environment,'reception',asBase64(body.signedXml),request);
    receipt = parseReply(xml,'reception',doc,environment,accessKey);
  } catch {
    receipt = {status:'INCIERTO',messages:['El SRI no confirmó la recepción. Consulte la autorización con la misma clave de acceso.']};
  }
  await append(db,scope,'reply:'+sequence,{kind:'reception',sequence,receipt});
  return {...base,...(await history(db,scope,time)).receipt};
}
