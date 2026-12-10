import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { normalizeGridSearchText } from './excelGrid'
import { focusAdjacentField } from './formNavigation'
import { TypingInput, TypingTextarea } from './TypingField'

type TextControl=HTMLInputElement|HTMLTextAreaElement
export const SavedTextContext=createContext<(field:string)=>readonly string[]>(()=>[])

export function savedText(records:readonly Record<string,unknown>[],fields:Record<string,string>) {
  return (title:string)=>records.flatMap(record=>{
    const value=record[fields[title]]
    return typeof value==='string'?[value]:[]
  })
}

export function SuggestionInput({title,value,change,suggestions=[],required,maxLength,readOnly,rows,placeholder,controlRef,onKeyDown,typingDefault,history=true,advanceOnChoose=true,afterChoose,url=false,clearLabel}:{
  title:string;value:string;change:(value:string)=>void;suggestions?:readonly string[];required?:boolean;maxLength?:number
  readOnly?:boolean;rows?:number;placeholder?:string;controlRef?:(element:TextControl|null)=>void
  onKeyDown?:(event:KeyboardEvent<TextControl>)=>void;typingDefault?:'fa'|'en';history?:boolean;advanceOnChoose?:boolean;url?:boolean
  afterChoose?:()=>void;clearLabel?:string
}) {
  const input=useRef<TextControl|null>(null)
  const saved=useContext(SavedTextContext)
  const list=useRef<HTMLDivElement>(null)
  const id=useId()
  const [searching,setSearching]=useState<false|'typed'|'browse'>(false)
  const [highlight,setHighlight]=useState(0)
  const query=normalizeGridSearchText(value.trim())
  const candidates=new Map<string,string>()
  for(const text of [...suggestions,...(history?saved(title):[])]){
    const label=text.trim(), key=normalizeGridSearchText(label)
    if(key&&key.includes(query)&&(!maxLength||label.length<=maxLength)&&!candidates.has(key))candidates.set(key,label)
  }
  const matches=[...candidates].sort(([a],[b])=>relevance(a)-relevance(b)).slice(0,60).map(([,label])=>label)
  const open=!readOnly&&matches.length>0&&(searching==='browse'||searching==='typed'&&
    matches.some(label=>normalizeGridSearchText(label)!==query))
  const active=Math.min(highlight,matches.length-1)

  function relevance(name:string){return name===query?0:name.startsWith(query)?1:2}

  useLayoutEffect(()=>{
    const popup=list.current
    if(!popup||!open)return
    function position(){
      const box=input.current?.getBoundingClientRect()
      if(!box||!popup)return
      const below=innerHeight-box.bottom,above=box.top
      const placeBelow=below>=180||below>=above
      const width=Math.min(Math.max(box.width,160),innerWidth-16)
      Object.assign(popup.style,{width:width+'px',left:Math.max(8,Math.min(box.right-width,innerWidth-width-8))+'px',
        top:placeBelow?box.bottom+4+'px':'auto',bottom:placeBelow?'auto':innerHeight-box.top+4+'px',
        maxHeight:Math.max(48,Math.min(240,(placeBelow?below:above)-8))+'px'})
    }
    popup.showPopover()
    position()
    window.addEventListener('resize',position)
    window.addEventListener('scroll',position,true)
    return ()=>{
      popup.hidePopover()
      window.removeEventListener('resize',position)
      window.removeEventListener('scroll',position,true)
    }
  },[open])

  useLayoutEffect(()=>{
    const popup=list.current
    if(!open||!popup)return
    const option=popup.children[active] as HTMLElement|undefined
    if(option&&(option.offsetTop<popup.scrollTop||option.offsetTop+option.offsetHeight>popup.scrollTop+popup.clientHeight))
      option.scrollIntoView({block:'nearest'})
  },[open,active])

  function choose(index:number,advance:boolean){
    const chosen=matches[index]
    if(!chosen)return
    change(chosen)
    setSearching(false)
    if(afterChoose){afterChoose();return}
    const field=input.current
    if(!field||advance&&focusAdjacentField(field))return
    field.focus()
    requestAnimationFrame(()=>{
      if(document.activeElement===field&&field.value===chosen)field.setSelectionRange(chosen.length,chosen.length)
    })
  }
  const control={
    role:'combobox','aria-label':title,'aria-haspopup':'listbox' as const,'aria-expanded':open,
    'aria-autocomplete':'list' as const,'aria-controls':id,'aria-activedescendant':open?id+'-'+active:undefined,
    readOnly,required,maxLength,value,placeholder,typingDefault,
    onBlur:()=>setSearching(false),
    onChange:(event:React.ChangeEvent<TextControl>)=>{change(event.target.value);setHighlight(0);setSearching(event.target.value.trim()?'typed':false)},
    onKeyDown:(event:KeyboardEvent<TextControl>)=>{
        if(event.nativeEvent.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
        if(event.key==='Enter'&&open){
          event.preventDefault();event.stopPropagation();choose(active,advanceOnChoose&&!rows)
        }else if(event.key==='Escape'&&open){
          event.preventDefault();event.stopPropagation();setSearching(false)
        }else if(['ArrowDown','ArrowUp'].includes(event.key)&&matches.length){
          event.preventDefault();event.stopPropagation()
          if(!open){setHighlight(0);setSearching('browse');return}
          setHighlight(Math.max(0,Math.min(matches.length-1,active+(event.key==='ArrowDown'?1:-1))))
        }else onKeyDown?.(event)
    }
  }
  const attach=(element:TextControl|null)=>{input.current=element;controlRef?.(element)}
  return <div className="suggestion-input">
    {rows?<TypingTextarea {...control} role={undefined} aria-expanded={undefined} rows={rows} ref={attach}/>:<TypingInput {...control} ref={attach}
      type={url?'url':'text'} dir={url?'ltr':undefined} pattern={url?'https://.+':undefined} clearLabel={clearLabel}
      clear={clearLabel?()=>{setSearching(false);change('')}:undefined}/>}
    <div ref={list} id={id} className="suggestion-options" role="listbox" aria-label={'پیشنهادهای '+title} popover="manual">
      {open&&matches.map((option,index)=><button type="button" role="option" tabIndex={-1} key={option} id={id+'-'+index}
        aria-selected={index===active} onPointerDown={event=>event.preventDefault()} onClick={()=>choose(index,false)}>{option}</button>)}
    </div>
  </div>
}
