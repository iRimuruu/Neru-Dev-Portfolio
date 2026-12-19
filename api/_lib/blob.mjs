import { get, put, list, issueSignedToken, presignUrl } from '@vercel/blob';

const access = 'private';
export const loja = {
  async get(caminho) {
    const r = await get(caminho, { access });
    return r?.statusCode === 200 ? new Response(r.stream).text() : null;
  },
  put: (caminho, texto) => put(caminho, texto, { access, addRandomSuffix: false, contentType: 'application/json' }),
  upload: (caminho, corpo) => put(caminho, corpo, { access, addRandomSuffix: false, multipart: true }),
  async list(prefix) {
    const caminhos = [];
    let cursor;
    do {
      const r = await list({ prefix, cursor });
      caminhos.push(...r.blobs.map(b => b.pathname));
      cursor = r.cursor;
    } while (cursor);
    return caminhos;
  },
  async sign(pathname) {
    const validUntil = Date.now() + 10 * 60 * 1000;
    const chave = await issueSignedToken({ pathname, operations: ['get'], validUntil });
    return (await presignUrl(chave, { operation: 'get', pathname, access, validUntil })).presignedUrl;
  },
};
