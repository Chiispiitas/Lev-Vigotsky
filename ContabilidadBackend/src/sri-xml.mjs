import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { RequestError } from './errors.mjs';

const enc = new TextEncoder();
const ds = 'http://www.w3.org/2000/09/xmldsig#';
const soap = 'http://schemas.xmlsoap.org/soap/envelope/';
export const maxSignedSize = 245760;
const taxCodes = new Map([[0,['0','6','7']],[5,['5']],[8,['8']],[12,['2']],[13,['10']],[14,['3']],[15,['4']]]);
const check = (ok, msg) => { if (!ok) throw new RequestError(400, msg); };
const xmlFail = () => { throw new RequestError(400, 'El XML no tiene la estructura requerida.'); };
function parse(xml) {
  if (typeof xml !== 'string' || !xml.length || /<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) xmlFail();
  try {
    const document = new DOMParser({ onError:xmlFail }).parseFromString(xml, 'application/xml');
    if (!document.documentElement || document.doctype) xmlFail();
    return document.documentElement;
  } catch { return xmlFail(); }
}
function children(node, name, ns = '') {
  return Array.from(node.childNodes).filter(n => n.nodeType === 1 && n.localName === name && (n.namespaceURI || '') === ns);
}
function child(node, name, ns = '') {
  const found = children(node, name, ns);
  if (found.length !== 1) xmlFail();
  return found[0];
}
function value(node, field) {
  const c = child(node, field);
  if (Array.from(c.childNodes).some(n => n.nodeType === 1)) xmlFail();
  return c.textContent.trim();
}
function optional(node, field) { return children(node,field).length ? value(node,field) : ''; }

export async function invoiceKey(d, environment) {
  check(['1','2'].includes(environment), 'Seleccione el ambiente SRI.');
  check(d?.type === 'sale' && /^\d{3}-\d{3}-\d{9}$/.test(d.number) && /^\d{13}$/.test(d.issuer?.taxId),
    'La venta debe tener RUC y número fiscal para consultar el SRI.');
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(d.id));
  const numeric = String(new DataView(hash).getUint32(0) % 100000000).padStart(8, '0');
  const raw = d.date.split('-').reverse().join('') + '01' + d.issuer.taxId + environment + d.number.replaceAll('-','') + numeric + '1';
  const sum = [...raw].reverse().reduce((total,n,i) => total + Number(n) * (2+i%6), 0);
  const digit = 11 - (sum % 11);
  return raw + (digit === 11 ? 0 : digit === 10 ? 1 : digit);
}

function compareValue(node, field, expected) {
  check(value(node,field) === expected, 'El campo ' + field + ' difiere de la venta registrada.');
}
function amount(node, field, expected, scale = 2) {
  const raw = value(node,field);
  const excessivePrecision = /[1-9]/.test((raw.split('.')[1] || '').slice(scale));
  check(/^\d{1,15}(\.\d{1,6})?$/.test(raw) && !excessivePrecision && expected === Number(raw),
    'El importe de ' + field + ' difiere de la venta.');
}
export function validateInvoice(xml, d, environment, key) {
  check(typeof xml === 'string' && enc.encode(xml).length <= maxSignedSize, 'El XML firmado supera el tamaño permitido.');
  const root = parse(xml);
  check(root.tagName === 'factura' && !root.namespaceURI && root.getAttribute('id') === 'comprobante', 'Se requiere una factura SRI firmada.');
  const signature = child(root,'Signature',ds);
  check(!Array.from(root.getElementsByTagName('*')).some(n => Array.from(n.attributes)
    .some(a => a.localName.toLowerCase() === 'id' && a.value === 'comprobante')), 'El XML repite el identificador firmado.');
  const signatureInfo = child(signature,'SignedInfo',ds);
  check(children(signatureInfo,'Reference',ds).some(ref => ref.getAttribute('URI') === '#comprobante') &&
    child(signature,'SignatureValue',ds).textContent.trim() && child(signature,'KeyInfo',ds).getElementsByTagNameNS(ds,'X509Certificate').length > 0,
    'La firma debe referenciar la factura e incluir el certificado del emisor.');
  const issuer = child(root,'infoTributaria'), invoice = child(root,'infoFactura');
  const [estab,ptoEmi,secuencial] = d.number.split('-');
  for (const [k,v] of Object.entries({ambiente:environment,tipoEmision:'1',codDoc:'01',claveAcceso:key,ruc:d.issuer.taxId,
    razonSocial:d.issuer.name,dirMatriz:d.issuer.address,estab,ptoEmi,secuencial})) compareValue(issuer,k,v);
  for (const [k,v] of Object.entries({identificacionComprador:d.contactTaxId,razonSocialComprador:d.contactName,
    fechaEmision:d.date.split('-').reverse().join('/')})) compareValue(invoice,k,v);
  amount(invoice,'totalSinImpuestos',d.subtotal); amount(invoice,'importeTotal',d.total);
  const lines = children(child(root,'detalles'),'detalle');
  check(lines.length === d.lines.length,'Las líneas difieren de la venta.');
  const taxGroups = new Map();
  let discounts = 0;
  for (const [i,line] of lines.entries()) {
    const booked = d.lines[i], iva = child(child(line,'impuestos'),'impuesto');
    compareValue(line,'codigoPrincipal',booked.sku); compareValue(line,'descripcion',booked.name);
    amount(line,'cantidad',booked.qty,6); amount(line,'precioUnitario',booked.price,6);
    amount(line,'descuento',booked.discount); amount(line,'precioTotalSinImpuesto',booked.base);
    discounts += Math.round(booked.discount * 100);
    const code = value(iva,'codigoPorcentaje');
    check(taxCodes.get(booked.taxRate)?.includes(code), 'La tarifa de IVA difiere de la venta.');
    compareValue(iva,'codigo','2'); amount(iva,'baseImponible',booked.base);
    amount(iva,'tarifa',booked.taxRate); amount(iva,'valor',booked.tax);
    const g = taxGroups.get(code) || {base:0,tax:0};
    g.base += Math.round(booked.base*100); g.tax += Math.round(booked.tax*100); taxGroups.set(code,g);
  }
  amount(invoice,'totalDescuento',discounts/100);
  const totals = children(child(invoice,'totalConImpuestos'),'totalImpuesto');
  check(totals.length === taxGroups.size,'Los totales de IVA difieren de la venta.');
  for (const group of totals) {
    compareValue(group,'codigo','2');
    const code = value(group,'codigoPorcentaje'), booked = taxGroups.get(code);
    check(booked, 'Resumen de IVA incorrecto.');
    amount(group,'baseImponible',booked.base/100); amount(group,'valor',booked.tax/100); taxGroups.delete(code);
  }
}

function sriMessages(node) {
  const messages = Array.from(node.getElementsByTagName('mensaje')).filter(m=>children(m,'mensaje').length);
  return messages.slice(0,30).map(m=>[optional(m,'identificador'),value(m,'mensaje'),optional(m,'informacionAdicional')].filter(Boolean).join(' · ').slice(0,1600));
}
export function parseReply(xml, operation, d, environment, key) {
  const envelope = parse(xml);
  if (envelope.namespaceURI !== soap || envelope.localName !== 'Envelope') xmlFail();
  const body = child(envelope,'Body',soap);
  if (operation === 'reception') {
    const response = child(body,'validarComprobanteResponse','http://ec.gob.sri.ws.recepcion');
    const receipt = child(response,'RespuestaRecepcionComprobante'), status = value(receipt,'estado');
    if (!['RECIBIDA','DEVUELTA'].includes(status)) xmlFail();
    return {status,messages:sriMessages(receipt)};
  }
  const response = child(body,'autorizacionComprobanteResponse','http://ec.gob.sri.ws.autorizacion');
  const answer = child(response,'RespuestaAutorizacionComprobante');
  if (value(answer,'claveAccesoConsultada') !== key) xmlFail();
  const count = value(answer,'numeroComprobantes');
  if (count === '0') return {status:'PENDIENTE',messages:[]};
  const authorizations = children(child(answer,'autorizaciones'),'autorizacion');
  if (!/^\d+$/.test(count) || Number(count) !== authorizations.length || !authorizations.length) xmlFail();
  const authorized = authorizations.find(a => value(a,'estado') === 'AUTORIZADO');
  if (!authorized) {
    const latest = authorizations[0], status = value(latest,'estado');
    if (!['NO AUTORIZADO','RECHAZADO','EN PROCESO','PROCESANDO'].includes(status)) xmlFail();
    return {status:['NO AUTORIZADO','RECHAZADO'].includes(status)?'NO AUTORIZADO':'PENDIENTE',messages:sriMessages(latest)};
  }
  const authorizationNumber = value(authorized,'numeroAutorizacion'), authorizedAt = value(authorized,'fechaAutorizacion');
  const receiptEnvironment = value(authorized,'ambiente').normalize('NFD').replace(/\p{M}/gu,'').toUpperCase();
  check(authorizationNumber === key && Number.isFinite(Date.parse(authorizedAt)) &&
    receiptEnvironment === (environment === '1' ? 'PRUEBAS' : 'PRODUCCION'), 'Autorización incoherente.');
  validateInvoice(value(authorized,'comprobante'),d,environment,key);
  return {status:'AUTORIZADO',messages:sriMessages(authorized),authorizationNumber,authorizedAt,authorizationXml:new XMLSerializer().serializeToString(authorized)};
}
