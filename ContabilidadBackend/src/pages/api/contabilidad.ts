import type { APIRoute } from 'astro';
import { dispatch, RequestError } from '../../service.mjs';
import { store } from '../../store.mjs';

export const prerender = false;
const origins = new Set(['https://ueplv.com', 'https://www.ueplv.com']);
const maxBytes = 320000;

async function readBody(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new RequestError(415, 'Se requiere contenido JSON.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, 'Solicitud vacía.');
  let bytes = 0;
  let value = '';
  const decoder = new TextDecoder();
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.length;
    if (bytes > maxBytes) { await reader.cancel(); throw new RequestError(413, 'La operación es demasiado grande.'); }
    value += decoder.decode(part.value, {stream:true});
  }
  let body;
  try { body = JSON.parse(value + decoder.decode()); }
  catch { throw new RequestError(400, 'JSON inválido.'); }
  if (body?.action !== 'sriSubmit' && bytes > 98304) throw new RequestError(413, 'La operación es demasiado grande.');
  return body;
}

export const ALL: APIRoute = async ({ request }) => {
  const origin = request.headers.get('origin');
  const headers: Record<string,string> = {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'private, no-store',
    'Vary':'Origin', 'X-Content-Type-Options':'nosniff',
  };
  if (origin && !origins.has(origin)) return new Response(null, {status:403, headers});
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
  headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
  if (request.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (request.method !== 'POST') return new Response(null, {status:405, headers:{...headers, Allow:'POST, OPTIONS'}});
  try {
    const body = await readBody(request);
    // The hosting proxy reserves Authorization for its own Wix OAuth tokens.
    return new Response(JSON.stringify(await dispatch(store, body, body?.token)), {headers});
  } catch (error) {
    const known = error instanceof RequestError;
    if (!known) console.error('Accounting request failed', error instanceof Error ? error.name : 'Service error');
    return new Response(JSON.stringify({error:known ? error.message : 'No se pudo acceder a los libros. Intente de nuevo.'}),
      {status:known ? error.status : 503, headers});
  }
};
