import { download, usd, qty } from "./presentation.js";

let library;
function loadLibrary() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!library) library = new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src=new URL("./vendor/xlsx.full.min.js",import.meta.url);
    script.onload=()=>resolve(window.XLSX);
    script.onerror=()=>{library=null;script.remove();reject(Error("No se pudo cargar el exportador."));};
    document.head.append(script);
  });
  return library;
}

const xml = text => String(text??"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,"")
  .replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[char]));
const headings = table => table.head.map(label=>label.replace(/^#/,""));
const moneyColumns = table => table.currency ?? table.head.flatMap((h,i)=>h.startsWith("#")?[i]:[]);
const columnSizes = table => headings(table).map((heading,i)=>{
  let size=Math.max(10,heading.length+2);
  for(const row of table.rows)size=Math.max(size,String(row[i]??"").length+2);
  return Math.min(45,size);
});
const ns="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const header='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const workbookMime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const documentMime="application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function workbook(X,model) {
  const wb=X.utils.book_new();
  wb.Props={Title:model.title,Author:"VERÓNICA SOFTWARE CONTABLE"};
  for(const [index,table] of model.tables.entries()) {
    const title=table.title||model.title;
    const data=[[title],...(model.meta||[]),[],headings(table),...table.rows];
    const sheet=X.utils.aoa_to_sheet(data);
    const start=2+(model.meta||[]).length;
    const headerRange=X.utils.encode_range({r:start,c:0},{r:data.length-1,c:table.head.length-1});
    sheet["!autofilter"]={ref:headerRange};
    sheet["!cols"]=columnSizes(table).map((size,i)=>({wch:Math.max(size,i===0?20:0,i===1?24:0)}));
    if(table.head.length>1) sheet["!merges"]=[{s:{r:0,c:0},e:{r:0,c:table.head.length-1}}];
    const currency=new Set(moneyColumns(table));
    table.rows.forEach((row,r)=>row.forEach((v,c)=>{
      if(typeof v!=="number")return;
      const cell=sheet[X.utils.encode_cell({r:start+1+r,c})];
      if(cell && currency.has(c))cell.z='"$"#,##0.00;[Red]("$"#,##0.00);"$"0.00';
    }));
    const name=title.replace(/[\\/?*:[\]]/g," ").trim().slice(0,28)||"Reporte";
    X.utils.book_append_sheet(wb,sheet,index?name+" "+(index+1):name);
  }
  return X.write(wb,{bookType:"xlsx",type:"array",compression:true});
}

function paragraph(text,{size=22,bold=false,align="",after=65,keep=false}={}) {
  return '<w:p><w:pPr>'+(keep?'<w:keepNext/>':'')+(align?'<w:jc w:val="'+align+'"/>':'')+
    '<w:spacing w:after="'+after+'"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Cambria" w:hAnsi="Cambria"/>'+
    (bold?'<w:b/>':'')+'<w:sz w:val="'+size+'"/></w:rPr><w:t xml:space="preserve">'+xml(text)+'</w:t></w:r></w:p>';
}
function wordTable(table,width) {
  const factors=columnSizes(table),weight=factors.reduce((a,b)=>a+b,0);
  const widths=factors.map(v=>Math.floor(v*width/weight));
  widths[widths.length-1]+=width-widths.reduce((a,b)=>a+b,0);
  const currency=new Set(moneyColumns(table)),quantities=new Set(table.quantities||[]);
  function row(cells,head=false) {
    return '<w:tr><w:trPr>'+(head?'<w:tblHeader/>':'')+'<w:cantSplit/></w:trPr>'+
      cells.map((cell,i)=>{
        const number=currency.has(i)||quantities.has(i), amount=typeof cell==="number";
        const text=amount && currency.has(i)?usd(cell):amount && quantities.has(i)?qty(cell):cell;
        return '<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="'+widths[i]+'"/>'+
          (head?'<w:shd w:val="clear" w:fill="E4EDE8"/>':'')+'</w:tcPr>'+
          paragraph(text,{size:20,bold:head,align:number?"right":"left",after:35})+'</w:tc>';
      }).join("")+'</w:tr>';
  }
  return '<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="'+width+'"/><w:tblLayout w:type="fixed"/>'+
    '<w:tblCellMar><w:top w:type="dxa" w:w="50"/><w:bottom w:type="dxa" w:w="50"/><w:left w:type="dxa" w:w="75"/><w:right w:type="dxa" w:w="75"/></w:tblCellMar></w:tblPr>'+
    '<w:tblGrid>'+widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join("")+'</w:tblGrid>'+row(headings(table),true)+table.rows.map(r=>row(r)).join("")+'</w:tbl>';
}
function wordFile(X,model) {
  const wide=model.tables.some(t=>t.head.length>=7);
  const pageWidth=wide?16838:11906, pageHeight=wide?11906:16838, margin=810;
  let body=paragraph(model.title,{size:34,bold:true,keep:true,after:125});
  for(const [label,val] of model.meta||[])body+=paragraph(label+" • "+(val??""),{size:21,after:45});
  for(const t of model.tables) {
    if(t.title && t.title!==model.title)body+=paragraph(t.title,{size:25,bold:true,keep:true,after:80});
    body+=wordTable(t,pageWidth-margin*2)+paragraph("",{size:8,after:20});
  }
  const document=header+'<w:document xmlns:w="'+ns+'"><w:body>'+body+
    '<w:sectPr><w:pgSz w:w="'+pageWidth+'" w:h="'+pageHeight+'"'+(wide?' w:orient="landscape"':'')+'/>'+
    '<w:pgMar w:top="'+margin+'" w:bottom="'+margin+'" w:left="'+margin+'" w:right="'+margin+'" w:header="300" w:footer="300"/></w:sectPr></w:body></w:document>';
  const pkg=X.CFB.utils.cfb_new();
  const add=(name,contents)=>X.CFB.utils.cfb_add(pkg,name,new TextEncoder().encode(contents));
  const relns="http://schemas.openxmlformats.org/package/2006/relationships";
  add("[Content_Types].xml",header+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  add("_rels/.rels",header+'<Relationships xmlns="'+relns+'"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  add("word/document.xml",document);
  return X.CFB.write(pkg,{fileType:"zip",type:"buffer",compression:true});
}

export async function downloadReport(format,model) {
  const X=await loadLibrary();
  const data=format==="xlsx"?workbook(X,model):wordFile(X,model);
  download(model.filename+"."+format,data,format==="xlsx"?workbookMime:documentMime);
}
export const formatButtons='<button type="button" class="secondary" data-format="xlsx">Excel (.xlsx)</button><button type="button" class="secondary" data-format="docx">Word (.docx)</button>';
export function connectFormats(container,getModel) {
  for(const button of container.querySelectorAll("[data-format]"))button.onclick=async()=>{
    const model=getModel();if(!model)return;
    button.disabled=true;
    try{await downloadReport(button.dataset.format,model);}
    catch(err){
      let message=container.querySelector("[data-export-error]");
      if(!message){message=document.createElement("p");message.dataset.exportError="";message.setAttribute("role","alert");container.append(message);}
      message.textContent=err.message;
    }finally{button.disabled=false;}
  };
}
