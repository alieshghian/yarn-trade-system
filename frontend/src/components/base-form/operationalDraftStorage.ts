import { laboratoryDatabaseName } from '../../laboratoryPreview'
export type OperationalDraft = {
  mode: 'create' | 'edit'
  recordId: string | null
  values: Record<string, string>
}

export type OperationalDraftStorage = {
  read: () => Promise<OperationalDraft | undefined>
  write: (draft: OperationalDraft) => Promise<void>
  retain?: (draft: OperationalDraft) => Promise<void>
  clear: () => Promise<void>
}

let draftDatabase: Promise<IDBDatabase> | undefined

function openDraftDatabase() {
  if (!draftDatabase) {
    draftDatabase = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(laboratoryDatabaseName('global-trade-offline-drafts'), 1)
      request.onupgradeneeded = () => { request.result.createObjectStore('forms') }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch(error => {
      draftDatabase = undefined
      throw error
    })
  }
  return draftDatabase
}

/** Storage is isolated by authenticated account and form. Wait for the transaction to commit. */
export function operationalDraftStorage(userId: string, formId: string): OperationalDraftStorage {
  const key = JSON.stringify([userId, formId])
  async function access<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await openDraftDatabase()
    return new Promise<T>((resolve, reject) => {
      const transaction = mode === 'readwrite'
        ? database.transaction('forms', mode, { durability: 'strict' })
        : database.transaction('forms', mode)
      const request = operation(transaction.objectStore('forms'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error ?? request.error)
    })
  }
  return {
    read: () => access<OperationalDraft | undefined>('readonly', store => store.get(key)),
    write: async draft => { await access('readwrite', store => store.put(draft, key)) },
    clear: async () => { await access('readwrite', store => store.delete(key)) },
  }
}
