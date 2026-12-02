/* Parses a user-selected workbook in an isolated worker. Only the first sheet's five input columns are read. */
importScripts("./vendor/xlsx.full.min.js");

function checkWorkbook(buffer) {
  if (buffer.byteLength < 8 || buffer.byteLength > 2 * 1024 * 1024) throw Error("El archivo debe tener menos de 2 MB.");
  const view = new DataView(buffer);
  if (view.getUint32(0) === 0xd0cf11e0 && view.getUint32(4) === 0xa1b11ae1) return; // XLS compound file.
  if (view.getUint32(0) !== 0x504b0304) throw Error("Use un libro XLS o XLSX.");
  let end = view.byteLength - 22;
  const min = Math.max(0, end - 65535);
  while (end >= min && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < min) throw Error("La estructura del libro XLSX es inválida.");
  const entries = view.getUint16(end+10,true);
  if (entries > 300) throw Error("El libro contiene demasiados componentes.");
  let pos = view.getUint32(end+16,true), total = 0;
  for (let i=0;i<entries;i++) {
    if (pos+46>end || view.getUint32(pos,true)!==0x02014b50) throw Error("El índice del libro es inválido.");
    total += view.getUint32(pos+24,true);
    if (total>16*1024*1024) throw Error("El contenido del libro supera los 16 MB.");
    pos += 46 + view.getUint16(pos+28,true) + view.getUint16(pos+30,true) + view.getUint16(pos+32,true);
  }
}
self.onmessage = ({data}) => {
  try {
    checkWorkbook(data);
    const book=XLSX.read(data,{type:"array",sheets:0,sheetRows:252,cellFormula:false,cellHTML:false,cellStyles:false,bookVBA:false});
    const sheet=book.Sheets[book.SheetNames[0]];
    if(!sheet?.["!ref"]) throw Error("La primera hoja está vacía.");
    const range=XLSX.utils.decode_range(sheet["!fullref"] || sheet["!ref"]);
    if(range.e.r>250 || range.e.c>4) throw Error("Use las columnas A a E de la primera hoja, con hasta 250 artículos.");
    const lines=[];
    for(let r=0;r<=range.e.r;r++){
      const cells=[];
      for(let c=0;c<=Math.max(1,range.e.c);c++) {
        const cell=sheet[XLSX.utils.encode_cell({r,c})];
        const v=String(c===0 ? (cell?.w ?? cell?.v ?? "") : (cell?.v ?? ""));
        if(v.length>200||/[\r\n\t]/.test(v)) throw Error("Revise la celda "+XLSX.utils.encode_cell({r,c})+".");
        cells.push(v.includes('"')?'"'+v.replaceAll('"','""')+'"':v);
      }
      if(cells.some(Boolean))lines.push(cells.join("\t"));
    }
    self.postMessage({text:lines.join("\n")});
  }catch(e){self.postMessage({error:e.message||"No se pudo leer el libro."});}
};
