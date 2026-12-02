import { forge, XmlCanonicalizer } from "./vendor/fiscal-crypto.js";
import { h } from "./presentation.js";

const ds = "http://www.w3.org/2000/09/xmldsig#",
  xa = "http://uri.etsi.org/01903/v1.3.2#";
const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const b64 = (bytes) =>
  forge.util.encode64(forge.util.binary.raw.encode(new Uint8Array(bytes)));
const bytesFromBinary = (raw) => Uint8Array.from(raw, (c) => c.charCodeAt(0));
const sha = async (bytes) => b64(await crypto.subtle.digest("SHA-1", bytes));
const alg = (uri) => ' Algorithm="' + uri + '"';
const digestMethod = "<ds:DigestMethod" + alg(ds + "sha1") + "/>";
const namespaces = ' xmlns:ds="' + ds + '" xmlns:etsi="' + xa + '"';
const parse = (src) => new DOMParser().parseFromString(src, "application/xml");
const canonical = (node) =>
  new XmlCanonicalizer(false, false).Canonicalize(node);
const textBytes = (text) => new TextEncoder().encode(text);

function signer(bytes, password) {
  let p12;
  try {
    const asn = forge.asn1.fromDer(forge.util.createBuffer(bytes));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn, false, password);
  } catch {
    throw new Error(
      "No se pudo abrir el certificado. Revise el archivo y su contraseña.",
    );
  }
  const bags = p12.safeContents.flatMap((content) => content.safeBags);
  const keys = bags.filter((b) => b.key?.n && b.key?.d);
  const matched = bags
    .filter((b) => b.cert && !b.cert.getExtension("basicConstraints")?.cA)
    .map((b) => {
      const cert = b.cert;
      const usage = cert.getExtension("keyUsage");
      const key = keys.find(
        (k) =>
          cert.publicKey.n?.equals(k.key.n) && cert.publicKey.e.equals(k.key.e),
      )?.key;
      return { cert, key, usage };
    })
    .filter(
      (s) =>
        s.key &&
        (!s.usage || s.usage.digitalSignature || s.usage.nonRepudiation) &&
        Date.now() >= s.cert.validity.notBefore.getTime() &&
        Date.now() <= s.cert.validity.notAfter.getTime(),
    );
  if (matched.length !== 1)
    throw new Error(
      "Se requiere un certificado RSA de firma vigente, con una clave privada identificable.",
    );
  const { cert, key } = matched[0];
  if (key.n.bitLength() < 2048)
    throw new Error("La clave de firma debe tener al menos 2048 bits.");
  return { cert, key };
}
function dnValue(v) {
  const text = String(v);
  return text
    .replace(/([,+"\\<>;=])/g, "\\$1")
    .replace(/^([ #])/, "\\$1")
    .replace(/ $/, "\\ ");
}
function positiveInteger(value) {
  let hex = value.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  return forge.util.encode64(forge.util.hexToBytes(hex));
}
function reference(uri, digest, attributes = "", transform = "") {
  return (
    '<ds:Reference URI="#' +
    uri +
    '"' +
    attributes +
    ">" +
    transform +
    digestMethod +
    "<ds:DigestValue>" +
    digest +
    "</ds:DigestValue></ds:Reference>"
  );
}
// The caller supplies the XML produced from the selected ledger entry. No network or storage access.
export async function signInvoice(xml, pkcs12, password) {
  const doc = parse(xml),
    root = doc.documentElement;
  if (
    root.tagName !== "factura" ||
    root.getAttribute("id") !== "comprobante" ||
    doc.doctype ||
    root.getElementsByTagNameNS(ds, "Signature").length
  )
    throw new Error("Seleccione una factura sin firmar.");
  const { cert, key } = signer(pkcs12, password);
  const encodedCert = forge.asn1
    .toDer(forge.pki.certificateToAsn1(cert))
    .getBytes();
  const certDigest = await sha(bytesFromBinary(encodedCert));
  const uid = "S" + crypto.randomUUID();
  const signatureId = uid,
    propsId = uid + "-Properties",
    keyId = uid + "-Key",
    refId = uid + "-Document";
  const dn = cert.issuer.attributes
    .slice()
    .reverse()
    .map((a) => (a.shortName || a.type) + "=" + dnValue(a.value))
    .join(",");
  const props =
    "<etsi:SignedProperties" +
    namespaces +
    ' Id="' +
    propsId +
    '"><etsi:SignedSignatureProperties><etsi:SigningTime>' +
    new Date().toISOString().replace(/\.\d{3}Z$/, "Z") +
    "</etsi:SigningTime><etsi:SigningCertificate><etsi:Cert><etsi:CertDigest>" +
    digestMethod +
    "<ds:DigestValue>" +
    certDigest +
    "</ds:DigestValue></etsi:CertDigest><etsi:IssuerSerial><ds:X509IssuerName>" +
    h(dn) +
    "</ds:X509IssuerName>" +
    "<ds:X509SerialNumber>" +
    BigInt("0x" + cert.serialNumber).toString() +
    "</ds:X509SerialNumber></etsi:IssuerSerial></etsi:Cert></etsi:SigningCertificate>" +
    '</etsi:SignedSignatureProperties><etsi:SignedDataObjectProperties><etsi:DataObjectFormat ObjectReference="#' +
    refId +
    '"><etsi:Description>Comprobante electrónico</etsi:Description><etsi:MimeType>text/xml</etsi:MimeType></etsi:DataObjectFormat></etsi:SignedDataObjectProperties></etsi:SignedProperties>';
  const keyInfo =
    "<ds:KeyInfo" +
    namespaces +
    ' Id="' +
    keyId +
    '"><ds:X509Data><ds:X509Certificate>' +
    forge.util.encode64(encodedCert) +
    "</ds:X509Certificate></ds:X509Data><ds:KeyValue><ds:RSAKeyValue><ds:Modulus>" +
    positiveInteger(key.n) +
    "</ds:Modulus><ds:Exponent>" +
    positiveInteger(key.e) +
    "</ds:Exponent></ds:RSAKeyValue></ds:KeyValue></ds:KeyInfo>";
  const hashElement = async (source) =>
    sha(textBytes(canonical(parse(source).documentElement)));
  const [propHash, keyHash, docHash] = await Promise.all([
    hashElement(props),
    hashElement(keyInfo),
    sha(textBytes(canonical(root))),
  ]);
  const signedInfo =
    "<ds:SignedInfo" +
    namespaces +
    "><ds:CanonicalizationMethod" +
    alg(c14n) +
    "/>" +
    "<ds:SignatureMethod" +
    alg(ds + "rsa-sha1") +
    "/>" +
    reference(
      propsId,
      propHash,
      ' Type="http://uri.etsi.org/01903#SignedProperties"',
    ) +
    reference(keyId, keyHash) +
    reference(
      "comprobante",
      docHash,
      ' Id="' + refId + '"',
      "<ds:Transforms><ds:Transform" +
        alg(ds + "enveloped-signature") +
        "/></ds:Transforms>",
    ) +
    "</ds:SignedInfo>";
  const privateInfo = forge.pki.wrapRsaPrivateKey(
    forge.pki.privateKeyToAsn1(key),
  );
  const keyBytes = bytesFromBinary(forge.asn1.toDer(privateInfo).getBytes());
  let cryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      "pkcs8",
      keyBytes,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-1" },
      false,
      ["sign"],
    );
  } finally {
    keyBytes.fill(0);
  }
  const signed = b64(
    await crypto.subtle.sign(
      { name: "RSASSA-PKCS1-v1_5" },
      cryptoKey,
      textBytes(canonical(parse(signedInfo).documentElement)),
    ),
  );
  const signature =
    "<ds:Signature" +
    namespaces +
    ' Id="' +
    signatureId +
    '">' +
    signedInfo +
    "<ds:SignatureValue>" +
    signed +
    "</ds:SignatureValue>" +
    keyInfo +
    '<ds:Object><etsi:QualifyingProperties Target="#' +
    signatureId +
    '">' +
    props +
    "</etsi:QualifyingProperties></ds:Object></ds:Signature>";
  root.append(doc.importNode(parse(signature).documentElement, true));
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    new XMLSerializer().serializeToString(root)
  );
}
