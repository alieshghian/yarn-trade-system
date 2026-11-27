import { useLayoutEffect, useState } from 'react'
import { ApiError, message, request } from '../api'

type DraftCommand={key:string;path:string;body:unknown}
type CommandResult={id:string;firstLineId?:string}

export function draftScope(user:string,form:string,party:string){
  return 'exora.entry.v1.'+JSON.stringify([user,form,party])
}

export function readDraft<T>(scope:string):T|undefined {
  const value=localStorage.getItem(scope)
  return value?JSON.parse(value) as T:undefined
}

export function writeDraft<T>(scope:string,value:T) {
  localStorage.setItem(scope,JSON.stringify(value))
}

export function removeDraft(scope:string) {
  localStorage.removeItem(scope)
}

export function useEntryDraft<T>(scope:string,active:boolean,snapshot:T|undefined){
  const [error,setError]=useState('')
  useLayoutEffect(()=>{
    if(!active)return
    try {
      if(snapshot)writeDraft(scope,snapshot)
      else removeDraft(scope)
      setError('')
    }catch(e){setError('ذخیرهٔ پیش‌نویس در این مرورگر انجام نشد. '+message(e))}
  },[active,scope,snapshot])
  return error
}

export function pendingDraftCommand(scope:string) {
  return readDraft<DraftCommand>(scope+'.command')
}

export async function checkDraftCommand(scope:string){
  const command=pendingDraftCommand(scope)
  if(!command)return
  const result=await request<{result?:string}>('/document-commands/'+command.key)
  return result.result
}

export async function postDraft(scope:string,path:string,body:unknown){
  const pending=pendingDraftCommand(scope)
  if(!path&&!pending)throw new Error('درخواست ثبت در حال انتظار پیدا نشد.')
  const command=pending??{key:crypto.randomUUID(),path,body}
  writeDraft(scope+'.command',command)
  try {
    const result=await request<string|CommandResult>(command.path,'POST',command.body,command.key)
    return typeof result==='string'?result:result.firstLineId??result.id
  } catch(error){
    if(error instanceof ApiError&&[400,403,404,409,422].includes(error.status))removeDraft(scope+'.command')
    throw error
  }
}

export function clearDraftCommand(scope:string){
  removeDraft(scope+'.command')
}
