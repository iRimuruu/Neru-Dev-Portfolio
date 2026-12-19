// node cli/pedido.mjs novo <arquivo...> --cliente N --email E --transacao T
// node cli/pedido.mjs comprovante <token>
// node cli/pedido.mjs listar
// node cli/pedido.mjs apagar <token> [--forcar]
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { comprovante, eventosDe, politica, TOKEN } from '../api/_lib/entrega.mjs';

export { comprovante };

const LIMITE = 1024 ** 3; // armazenamento total do Blob no plano Hobby

async function sha256(caminho) {
  const h = createHash('sha256');
  for await (const pedaco of createReadStream(caminho)) h.update(pedaco);
  return h.digest('hex');
}

export async function novoPedido({ arquivos, cliente, email, transacao, resumo, vendedor, discord }, loja, url) {
  if (!arquivos.length) throw new Error('Informe ao menos um arquivo.');
  if (!cliente || !transacao) throw new Error('--cliente e --transacao são obrigatórios.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email ?? '')) throw new Error(`E-mail inválido: ${email}`);
  const infos = arquivos.map(local => ({ local, tamanho: statSync(local).size }));
  if (infos.reduce((s, a) => s + a.tamanho, 0) > LIMITE) throw new Error('Passa de 1 GB, o limite do plano.');

  // 128 bits: curto no link e impossível de adivinhar. A chave abre só o comprovante e nunca vai ao cliente.
  const [token, chave] = [0, 1].map(() => randomBytes(16).toString('base64url'));
  const prontos = [];
  for (const [i, { local, tamanho }] of infos.entries()) {
    const nome = basename(local);
    // O SDK monta a URL sem codificar o nome: só ASCII seguro. O nome original fica no pedido.
    const seguro = nome.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w.-]/g, '_');
    const caminho = `arquivos/${token}/${i + 1}/${seguro}`;
    const hash = await sha256(local);
    await loja.upload(caminho, createReadStream(local));
    prontos.push({ nome, caminho, tamanho, sha256: hash });
  }
  const termos = politica(resumo?.revisoesMax);
  // O pedido é gravado por último: nunca aponta para arquivo que não subiu.
  await loja.put(`pedidos/${token}.json`, JSON.stringify({ cliente, email, transacao, criado: new Date().toISOString(), arquivos: prontos, resumo, chave, vendedor, termos, discord }));

  const texto = `To: ${email}
Subject: Order delivery (PayPal ${transacao})

Hi ${cliente}, your files are here:
${url}/p/${token}

Terms:
${termos.map(t => `- ${t}`).join('\n')}

Files (SHA-256):
${prontos.map(a => `- ${a.nome}  ${a.sha256}`).join('\n')}
`;
  return { token, email: texto, arquivos: prontos, prova: `${url}/c/${token}/${chave}` };
}

const baixado = eventos => eventos.some(e => e.tipos.includes('baixou'));

export async function apagar(token, loja, { forcar } = {}) {
  const bruto = TOKEN.test(token ?? '') && await loja.get(`pedidos/${token}.json`);
  if (!bruto) throw new Error(`Pedido não encontrado: ${token}`);
  const p = JSON.parse(bruto);
  if (!forcar && !baixado(await eventosDe(token, loja))) throw new Error('Sem download registrado. Para apagar mesmo assim, use --forcar.');
  // Marca antes de apagar: a página nunca oferece (nem registra) arquivo ausente.
  await loja.put(`pedidos/${token}.json`, JSON.stringify({ ...p, apagado: p.apagado ?? new Date().toISOString() }));
  await loja.del(p.arquivos.map(a => a.caminho));
}

export async function listar(loja) {
  const pedidos = await Promise.all((await loja.list('pedidos/')).map(async caminho => {
    const token = caminho.slice('pedidos/'.length, -'.json'.length);
    const p = JSON.parse(await loja.get(caminho));
    return { token, criado: p.criado, cliente: p.cliente, transacao: p.transacao,
      bytes: p.apagado ? 0 : p.arquivos.reduce((s, a) => s + a.tamanho, 0),
      baixado: baixado(await eventosDe(token, loja)) };
  }));
  return pedidos.sort((a, b) => a.criado.localeCompare(b.criado));
}

async function main() {
  const { values, positionals: [comando, ...resto] } = parseArgs({ allowPositionals: true, options: { cliente: { type: 'string' }, email: { type: 'string' }, transacao: { type: 'string' }, forcar: { type: 'boolean' } } });
  // Fora do repositório (que é público): credencial e comprovantes de clientes.
  const privado = process.env.ENTREGA_DIR ?? join(homedir(), 'Documents', 'Jobs', 'entrega-comprovada');
  if (existsSync(join(privado, '.env'))) process.loadEnvFile(join(privado, '.env'));
  const { loja } = await import('../api/_lib/blob.mjs');
  const salvar = async token => {
    const html = await comprovante(token, loja);
    mkdirSync(join(privado, 'comprovantes'), { recursive: true });
    const saida = join(privado, 'comprovantes', `${token}.html`);
    writeFileSync(saida, html);
    return saida;
  };
  if (comando === 'novo') {
    const r = await novoPedido({ ...values, arquivos: resto }, loja, process.env.ENTREGA_URL ?? 'https://nerudev.vercel.app');
    console.log(r.email);
    console.log(`Comprovante online (só para você e o PayPal, NÃO envie ao cliente):\n${r.prova}`);
  } else if (comando === 'comprovante') {
    console.log(await salvar(resto[0]));
  } else if (comando === 'apagar') {
    // Guarda o comprovante local antes de mexer no servidor.
    console.log(await salvar(resto[0]));
    await apagar(resto[0], loja, values);
    console.log('Arquivos apagados. Pedido e registros mantidos.');
  } else if (comando === 'listar') {
    const todos = await listar(loja);
    for (const p of todos) console.log(`${p.criado.slice(0, 10)}  ${(p.bytes / 1048576).toFixed(1).padStart(7)} MB  ${p.baixado ? 'baixado    ' : 'NÃO baixado'}  ${p.cliente}  ${p.transacao}\n  ${p.token}`);
    console.log(`Ocupado: ${(todos.reduce((s, p) => s + p.bytes, 0) / 1048576).toFixed(1)} de 1024 MB`);
  } else {
    console.log('Uso: novo <arquivo...> --cliente N --email E --transacao T | comprovante <token> | listar | apagar <token> [--forcar]');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
