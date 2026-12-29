type Result = { data: any; error: Error | null };
export const isCloudflareConfigured = true;
export async function api(path: string, init: RequestInit = {}) {
  const response = await fetch('/api/' + path, { credentials: 'same-origin', ...init });
  let result: any;
  try { result = await response.json(); } catch { throw new Error('Cloudflare API returned an invalid response.'); }
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
class Query implements PromiseLike<Result> {
  private method = 'GET';
  private payload: any;
  private params = new URLSearchParams();
  constructor(private table: string) {}
  select(_columns: string) { return this; }
  order(column: string, options: { ascending: boolean }) { this.params.set('order', column); this.params.set('ascending', String(options.ascending)); return this; }
  limit(limit: number) { this.params.set('limit', String(limit)); return this; }
  eq(column: string, value: string) { this.params.set(column, value); return this; }
  insert(payload: any) { this.method='POST'; this.payload=payload; return this; }
  update(payload: any) { this.method='PATCH'; this.payload=payload; return this; }
  delete() { this.method='DELETE'; return this; }
  upsert(payload: any, _options: any) { this.method='PUT'; this.payload=payload; return this; }
  private async run(): Promise<Result> {
    try {
      const data = await api('data/' + encodeURIComponent(this.table) + '?' + this.params, {
        method: this.method, ...(this.payload === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.payload) })
      });
      return { data: data.data, error: null };
    } catch (error) { return { data: null, error: error instanceof Error ? error : new Error(String(error)) }; }
  }
  then<TResult1 = Result, TResult2 = never>(fulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null, rejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2> {
    return this.run().then(fulfilled, rejected);
  }
}
export const cloudflare = { from(table: string) { return new Query(table); } };
export async function uploadFile(bucket: string, folder: string, file: File) {
  const form = new FormData();
  form.append('bucket',bucket); form.append('folder',folder); form.append('file',file);
  return (await api('upload',{method:'POST',body:form})).url as string;
}
