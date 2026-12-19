import { get, put, list, del, issueSignedToken, presignUrl } from '@vercel/blob';

const access = 'private';
export const loja = {
  async get(caminho) {
    // Sem cache: o comando apagar regrava o pedido.
    const r = await get(caminho, { access, useCache: false });
    return r?.statusCode === 200 ? new Response(r.stream).text() : null;
  },
  put: (caminho, texto) => put(caminho, texto, { access, addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' }),
  upload: (caminho, corpo) => put(caminho, corpo, { access, addRandomSuffix: false, multipart: true }),
  del: caminhos => del(caminhos),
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
    const { presignedUrl } = await presignUrl(chave, { operation: 'get', pathname, access, validUntil });
    // Sem download=1 o Blob responde inline e o navegador só abre o arquivo.
    return `${presignedUrl}&download=1`;
  },
};
