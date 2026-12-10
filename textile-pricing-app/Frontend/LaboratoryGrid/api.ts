export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
export function message(error: unknown) {
  return error instanceof Error ? error.message : 'دریافت تنظیمات ممکن نشد.'
}

// The shared Exora designer calls this host adapter. Only its layout routes are mapped.
export async function request<T>(path: string, method = 'GET', layout?: unknown, _command?: string): Promise<T> {
  const route = /^\/form-layouts\/(production-analysis|fabric-catalog|yarn-catalog|service-catalog|product-pricing|temporary-pricing|legacy-pricing)(\/organization)?$/.exec(path)
  if (!route || (route[2] ? method !== 'PUT' && method !== 'DELETE' : method !== 'GET'))
    throw new ApiError('مسیر تنظیمات در دسترس نیست.', 404)
  const url = new URL('FormLayout', document.baseURI)
  url.searchParams.set('form', route[1])
  const write = method !== 'GET'
  if (write) url.searchParams.set('handler', method === 'PUT' ? 'Publish' : 'Remove')
  const token = document.querySelector<HTMLInputElement>('input[name="__RequestVerificationToken"]')
  const response = await fetch(url, {
    method: write ? 'POST' : 'GET',
    headers: write ? { 'Content-Type': 'application/json', RequestVerificationToken: token?.value ?? '' } : undefined,
    body: method === 'PUT' ? JSON.stringify(layout) : undefined,
    cache: 'no-store'
  })
  const json = response.headers.get('content-type')?.includes('application/json')
  if (!response.ok || (method === 'GET' && !json)) {
    const detail = json ? await response.json() : undefined
    throw new ApiError(detail?.error ?? 'دریافت یا ذخیرهٔ چیدمان سازمانی ممکن نشد.', response.status)
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>
}
