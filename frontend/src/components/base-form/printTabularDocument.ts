export type PrintedField = readonly [label:string,value:string]

type PrintableDocument = {
  title: string
  language: string
  direction: 'rtl'|'ltr'
  fields: readonly PrintedField[]
  headings: readonly string[]
  rows: readonly (readonly string[])[]
  totals: readonly PrintedField[]
}

/** Print structured document data independently of the screen's filters, viewport and controls. */
export function printTabularDocument({title,language,direction,fields,headings,rows,totals}:PrintableDocument) {
  const frame=document.createElement('iframe')
  frame.title=title
  frame.tabIndex=-1
  frame.setAttribute('aria-hidden','true')
  Object.assign(frame.style,{position:'fixed',width:'1px',height:'1px',border:'0',clipPath:'inset(50%)'})
  document.body.append(frame)
  const page=frame.contentDocument, printer=frame.contentWindow
  if(!page||!printer){frame.remove();return}

  const add=(parent:HTMLElement,tag:string,text?:string)=>{
    const element=page.createElement(tag)
    if(text!==undefined)element.textContent=text
    parent.append(element)
    return element
  }
  page.title=title
  page.documentElement.lang=language
  page.documentElement.dir=direction
  add(page.head,'style',`
    @page{size:A4 landscape;margin:12mm}
    body{font:11pt Arial,sans-serif;color:#152b27}
    h1{font-size:18pt;margin-block:0 1em}
    dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 24px}
    dl div{display:flex;gap:.5em}
    dt{font-weight:bold} dd{margin:0;overflow-wrap:anywhere}
    table{width:100%;border-collapse:collapse;margin-block:1em}
    thead{display:table-header-group} tr{break-inside:avoid}
    th,td{border:1px solid #a1afa9;padding:5px;text-align:start;overflow-wrap:anywhere}
    th{background:#edf3ef}
  `)
  add(page.body,'h1',title)
  const addFields=(items:readonly PrintedField[])=>{
    if(!items.length)return
    const list=add(page.body,'dl')
    for(const [label,value] of items){
      const field=add(list,'div')
      add(field,'dt',label)
      add(field,'dd',value).dir='auto'
    }
  }
  addFields(fields)
  const table=add(page.body,'table')
  const header=add(add(table,'thead'),'tr')
  for(const heading of headings)add(header,'th',heading).setAttribute('scope','col')
  const body=add(table,'tbody')
  for(const values of rows){
    const row=add(body,'tr')
    for(const value of values)add(row,'td',value).dir='auto'
  }
  addFields(totals)
  printer.addEventListener('afterprint',()=>frame.remove(),{once:true})
  requestAnimationFrame(()=>{try {printer.print()} catch {frame.remove()}})
}
