import { h } from "./presentation.js";
import { validCompanyLogo } from "./engine.js";

function readDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

export async function prepareCompanyLogo(file) {
  if (!file || file.size > 8 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error("Seleccione una imagen PNG, JPG o WebP de hasta 8 MB.");
  const image = new Image();
  image.src = await readDataURL(file);
  await image.decode().catch(() => {throw new Error("El archivo no contiene una imagen válida.");});
  for (const size of [640, 480, 360, 240, 160]) {
    const scale = Math.min(size / image.naturalWidth, size / image.naturalHeight, 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (validCompanyLogo(png)) return png;
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL("image/jpeg", 0.86);
    if (validCompanyLogo(jpeg)) return jpeg;
  }
  throw new Error("No se pudo reducir la imagen al tamaño del logotipo.");
}

export function openCompanyLogo(company, save) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label","Logotipo de la empresa");
  dialog.innerHTML = '<div class="dialog-head"><h2>Logotipo de la empresa</h2><button type="button" class="secondary" data-dismiss>Cerrar</button></div>'+
    '<div class="dialog-body"><p>'+h(company.profile.name)+'</p><label>Imagen del logotipo<input type="file" accept="image/png,image/jpeg,image/webp"></label>'+
    '<p data-preview></p><p role="alert" hidden></p><div class="dialog-actions"><button class="secondary" data-remove>Quitar logotipo</button><button class="primary" data-save>Guardar</button></div></div>';
  let image = company.logo || "", busy = false;
  const el = selector => dialog.querySelector(selector);
  const buttons = () => [...dialog.querySelectorAll("button,input")];
  const render = () => {
    el("[data-preview]").innerHTML = image ? '<img class="company-logo-preview" src="'+h(image)+'" alt="Logotipo de '+h(company.profile.name)+'">' : "";
    el("[data-remove]").hidden = !image;
    el("[data-save]").disabled = image === (company.logo || "");
  };
  const error = err => {el('[role="alert"]').hidden=false;el('[role="alert"]').textContent=err.message;};
  el("input").onchange = async e => {
    if (!e.target.files.length) return;
    busy = true; buttons().forEach(b=>b.disabled=true);
    try { image=await prepareCompanyLogo(e.target.files[0]);el('[role="alert"]').hidden=true;}
    catch(err){error(err);}
    finally {busy=false;buttons().forEach(b=>b.disabled=false);render();}
  };
  el("[data-remove]").onclick = () => {image="";el("input").value="";render();};
  el("[data-save]").onclick = async () => {
    if (busy) return;
    busy=true;buttons().forEach(b=>b.disabled=true);
    try {await save({type:"companyLogo",id:crypto.randomUUID(),data:{image}});dialog.close();}
    catch(err){error(err);}
    finally {busy=false;buttons().forEach(b=>b.disabled=false);render();}
  };
  el("[data-dismiss]").onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  document.body.append(dialog);render();dialog.showModal();
}
