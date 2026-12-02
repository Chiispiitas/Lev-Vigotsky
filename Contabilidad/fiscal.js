import { h, opt, usd, download } from "./presentation.js";
import { fiscalRequest } from "./client.js";

const select = (name, label, options) =>
  "<label>" +
  h(label) +
  '<select required name="' +
  name +
  '"><option value="">Seleccione</option>' +
  Object.entries(options)
    .map(([k, v]) => opt(k, v, ""))
    .join("") +
  "</select></label>";
const field = (name, label, attrs) =>
  "<label>" + label + '<input name="' + name + '" ' + attrs + "></label>";
const statuses = {
  SIN_ENVIO: "Sin envío registrado",
  ENVIANDO: "Envío en curso",
  RECIBIDA: "Recibida por el SRI",
  DEVUELTA: "Devuelta por el SRI",
  PENDIENTE: "Autorización pendiente",
  "NO AUTORIZADO": "No autorizado",
  AUTORIZADO: "Autorizado por el SRI",
  INCIERTO: "Recepción por confirmar",
};

export function openFiscalDialog(
  doc,
  { companyId, readOnly, logo },
  generate,
  payments,
  buyerTypes,
) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Comprobante electrónico");
  const envChoices = { 1: "Pruebas", 2: "Producción" };
  const selectFields =
    select("obligated", "Obligado a llevar contabilidad", {
      SI: "Sí",
      NO: "No",
    }) +
    select("buyerType", "Identificación del comprador", buyerTypes) +
    select("payment", "Forma de pago", payments) +
    doc.lines
      .map((l, i) =>
        l.taxRate === 0
          ? select("zero" + i, "IVA de " + l.name, {
              0: "Tarifa 0 %",
              6: "No objeto de impuesto",
              7: "Exento",
            })
          : "",
      )
      .join("");
  const edit = readOnly
    ? ""
    : '<form data-prepare><details open><summary>Preparar y firmar factura</summary><p>Factura nacional con IVA, régimen general.</p><div class="form-grid">' +
      selectFields +
      '</div><p class="actions"><button type="submit" value="preview" class="secondary">Vista previa del RIDE</button><button type="submit" value="export" class="secondary">Descargar XML sin firma</button></p><div class="form-grid">' +
      field(
        "certificate",
        "Certificado de firma",
        'type="file" accept=".p12,.pfx"',
      ) +
      field(
        "pin",
        "Contraseña del certificado",
        'type="password" autocomplete="off"',
      ) +
      '</div><p>El certificado y su contraseña se procesan en este dispositivo.</p><p class="actions"><button type="submit" value="sign" class="primary">Firmar y descargar XML</button></p></details></form>' +
      "<section data-reception><h3>Recepción del comprobante</h3>" +
      field(
        "signed",
        "Cargar XML firmado",
        'accept=".xml,text/xml,application/xml" type="file"',
      ) +
      '<p data-ready></p><p class="actions"><button type="button" data-send class="primary">Enviar al SRI</button></p></section>';
  dialog.innerHTML =
    '<div class="dialog-head"><h2>Comprobante electrónico</h2><button type="button" class="secondary" data-close>Cerrar</button></div>' +
    '<div class="dialog-body"><p><strong>' +
    h(doc.number) +
    "</strong> · " +
    h(doc.issuer?.name) +
    " · " +
    usd(doc.total) +
    "</p>" +
    select("environment", "Ambiente SRI", envChoices) +
    edit +
    '<section><h3>Autorización</h3><div data-status aria-live="polite"></div><p class="actions">' +
    '<button type="button" class="secondary" data-saved>Consultar registro</button>' +
    (readOnly
      ? ""
      : '<button type="button" class="secondary" data-query>Consultar al SRI</button>') +
    '<button type="button" hidden class="secondary" data-ride>Ver RIDE / PDF</button><button type="button" hidden class="secondary" data-download>Descargar autorización</button></p><p hidden data-official><a href="https://srienlinea.sri.gob.ec/comprobantes-electronicos-internet/publico/validezComprobantes.jsf" target="_blank" rel="noopener noreferrer">Verificar en el portal del SRI</a></p></section><p role="alert" hidden></p></div>';
  document.body.append(dialog);
  dialog.showModal();
  let signed = "",
    receipt = null,
    busy = false;
  const find = (s) => dialog.querySelector(s),
    environment = find("[name=environment]"),
    alert = find("[role=alert]");
  find("[data-close]").onclick = () => dialog.close();
  dialog.addEventListener(
    "close",
    () => {
      signed = "";
      receipt = null;
      dialog.remove();
    },
    { once: true },
  );
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  const fail = (message) => {
    throw new Error(message);
  };
  const run = (fn) => async (event) => {
    event?.preventDefault();
    if (busy) return;
    busy = true;
    alert.hidden = true;
    alert.textContent = "";
    const controls = Array.from(dialog.querySelectorAll("button,input,select"));
    // Snapshot values before locking controls so FormData still includes all selected fields.
    const values =
      event?.target?.tagName === "FORM"
        ? Object.fromEntries(new FormData(event.target))
        : null;
    controls.forEach((el) => (el.disabled = true));
    try {
      if (!environment.value) fail("Seleccione el ambiente SRI.");
      await fn(event, values);
    } catch (error) {
      alert.hidden = false;
      alert.textContent = error.message || "No se pudo completar la operación.";
    } finally {
      controls.forEach((el) => (el.disabled = false));
      busy = false;
    }
  };
  function setReady(text) {
    const label = find("[data-ready]");
    if (label) label.textContent = text;
  }
  function show(result) {
    receipt = result;
    const status = find("[data-status]");
    status.textContent = [
      statuses[result.status] || result.status,
      result.authorizationNumber || result.accessKey,
      result.authorizedAt,
      ...(result.messages || []),
    ]
      .filter(Boolean)
      .join(" · ");
    find("[data-ride]").hidden = !(result.status === "AUTORIZADO" && result.authorizationXml);
    find("[data-download]").hidden = !(
      result.status === "AUTORIZADO" && result.authorizationXml
    );
  }
  function clear() {
    find("[data-ride]").hidden = true;
    signed = "";
    receipt = null;
    setReady("");
    find("[data-status]").textContent = "";
    find("[data-download]").hidden = true;
    find("[data-official]").hidden = environment.value !== "2";
    const upload = find("[name=signed]");
    if (upload) upload.value = "";
  }
  environment.onchange = clear;
  find("[data-saved]").onclick = run(async () =>
    show(
      await fiscalRequest("sriReceipt", companyId, doc.id, environment.value),
    ),
  );
  find("[data-download]").onclick = () => {
    if (receipt?.authorizationXml)
      download(
        "Autorizacion-" + receipt.accessKey + ".xml",
        receipt.authorizationXml,
        "application/xml",
      );
  };
  find("[data-ride]").onclick = run(async () => {
    const {fiscalPrintData,openPrintPreview}=await import("./documents.js");
    if(receipt?.status==="AUTORIZADO" && receipt.authorizationXml)openPrintPreview(fiscalPrintData(receipt.authorizationXml),logo);
  });
  if (readOnly) return;
  find("[data-query]").onclick = run(async () =>
    show(
      await fiscalRequest("sriStatus", companyId, doc.id, environment.value),
    ),
  );
  find("[data-prepare]").onsubmit = run(async (event, values) => {
    values.environment = environment.value;
    values.zeroCodes = doc.lines.map((_, i) => values["zero" + i]);
    const { key, xml } = await generate(doc, values);
    if (event.submitter?.value === "preview") {
      const {fiscalPrintData,openPrintPreview}=await import("./documents.js");
      openPrintPreview(fiscalPrintData(xml,true),logo);
      return;
    }
    if (event.submitter?.value !== "sign") {
      download(key + ".xml", xml, "application/xml");
      return;
    }
    const file = values.certificate;
    if (!file?.size || file.size > 2 * 1024 * 1024)
      fail("Seleccione un certificado .p12 o .pfx de hasta 2 MB.");
    const certBytes = await file.arrayBuffer();
    const { signInvoice } = await import("./sign.js");
    try {
      signed = await signInvoice(xml, certBytes, values.pin);
    } finally {
      new Uint8Array(certBytes).fill(0);
      find("[name=pin]").value = "";
      find("[name=certificate]").value = "";
    }
    find("[name=signed]").value = "";
    download(key + "-firmado.xml", signed, "application/xml");
    setReady("Factura firmada en este dispositivo · " + key);
  });
  find("[data-prepare]").onchange = () => {
    signed = "";
    setReady("");
  };
  find("[name=signed]").onchange = () => {
    signed = "";
    setReady("");
  };
  find("[data-send]").onclick = run(async () => {
    const file = find("[name=signed]").files[0];
    if (file && file.size > 240 * 1024)
      fail("El XML firmado supera los 240 KB.");
    const src = file ? await file.text() : signed;
    if (!src) fail("Firme la factura o cargue su XML firmado.");
    if (/<!DOCTYPE/i.test(src))
      fail("El XML firmado contiene una declaración incompatible.");
    const root = new DOMParser().parseFromString(
      src,
      "application/xml",
    ).documentElement;
    if (
      root.tagName !== "factura" ||
      root.querySelector("infoTributaria > ambiente")?.textContent !==
        environment.value ||
      !root.getElementsByTagNameNS(
        "http://www.w3.org/2000/09/xmldsig#",
        "Signature",
      ).length
    )
      fail("Revise la firma y el ambiente del archivo XML.");
    const retry =
      receipt &&
      ["INCIERTO", "DEVUELTA", "PENDIENTE", "NO AUTORIZADO"].includes(
        receipt.status,
      );
    if (
      !window.confirm(
        (retry ? "Reintentar el envío" : "Enviar la factura") +
          " " +
          doc.number +
          " por " +
          usd(doc.total) +
          " al SRI en " +
          envChoices[environment.value] +
          "?",
      )
    )
      return;
    show(
      await fiscalRequest("sriSubmit", companyId, doc.id, environment.value, {
        signedXml: src,
        confirmed: true,
        retry: Boolean(retry),
      }),
    );
  });
}
