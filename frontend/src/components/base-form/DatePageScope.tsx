import { createContext, useContext, type ReactNode } from 'react'

export const DatePageContext = createContext<{ pageId: string; userId?: string } | null>(null)

export function DatePageScope({ pageId, userId, children }: { pageId: string; userId?: string; children: ReactNode }) {
  const parent = useContext(DatePageContext)
  return <DatePageContext.Provider value={{
    pageId: parent ? parent.pageId + '/' + pageId : pageId,
    userId: userId ?? parent?.userId,
  }}>{children}</DatePageContext.Provider>
}
