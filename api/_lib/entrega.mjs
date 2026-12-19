export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
  .replace(/&#60;/g, '&lt;').replace(/&#62;/g, '&gt;');
export const quando = iso => `${iso} (UTC) · ${new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (Brasília)`;
export const TOKEN = /^[\w-]{43}$/;

const TERMOS = [
  'Recebi acesso aos arquivos deste pedido. Sei que meu IP, navegador e a data de acesso são registrados e podem ser usados como prova de entrega.',
  'I received access to the files of this order. I understand that my IP address, browser and access time are recorded and may be used as proof of delivery.',
];
const resposta = (status, corpo) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Entrega / Delivery</title><style>body{font:16px/1.5 system-ui;max-width:42rem;margin:2rem auto;padding:0 1rem}code{word-break:break-all}li{margin-bottom:1.5rem}button{font:inherit;padding:.5rem 1rem}</style>${corpo}`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
function ficha(r) {
  if (!r) return '';
  const linha = (nome, v, pago) => `<li>${nome}: ${esc(r.moeda)} ${Number(v).toFixed(2)} · ${pago ? 'pago / paid' : 'pendente / pending'}</li>`;
  return `<h2>${esc(r.titulo)}</h2><p>${r.tipo === 'final' ? 'Entrega final / Final delivery' : 'Prévia / Preview'} · situação na data desta entrega / status on the delivery date</p><ul>${linha('Sinal / Upfront', r.sinal, r.sinalPago)}${linha('Final', r.final, r.finalPago)}</ul>`;
}
const nada = () => resposta(404, '<p>Pedido não encontrado. / Order not found.</p>');

export async function entrega(request, loja) {
  const url = new URL(request.url);
  const token = url.searchParams.get('token') ?? url.pathname.split('/p/')[1];
  if (!TOKEN.test(token ?? '')) return nada();
  const bruto = await loja.get(`pedidos/${token}.json`);
  if (!bruto) return nada();
  const pedido = JSON.parse(bruto);
  if (request.method === 'HEAD') return new Response(null, { headers: { 'cache-control': 'no-store' } });

  const registrar = (tipos, extra) => {
    const agora = new Date().toISOString();
    return loja.put(`eventos/${token}/${agora.replace(/:/g, '-')}-${crypto.randomUUID()}.json`, JSON.stringify({
      quando: agora, tipos, ...extra,
      ip: request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? '',
      pais: request.headers.get('x-vercel-ip-country') ?? '',
      navegador: request.headers.get('user-agent') ?? '',
    }));
  };

  if (request.method === 'POST') {
    if (pedido.apagado) return resposta(410, '<p>Arquivos removidos. Fale com o vendedor. / Files removed. Contact the seller.</p>');
    const form = await request.formData();
    const i = String(form.get('arquivo') ?? '');
    const arquivo = /^\d+$/.test(i) ? pedido.arquivos[i] : undefined;
    if (!arquivo) return nada();
    if (form.get('aceito') !== 'sim') return resposta(400, '<p>Marque o aceite para baixar. / Accept the terms to download.</p>');
    const destino = await loja.sign(arquivo.caminho);
    // O registro vem antes da entrega: sem prova, sem arquivo.
    await registrar(['aceitou', 'baixou'], { arquivo: arquivo.nome, sha256: arquivo.sha256 });
    return new Response(null, { status: 303, headers: { location: destino, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }

  // shortcut: cada abertura gasta 1 operação de escrita do Blob (2.000/mês no Hobby); agrupar se chegar perto.
  await registrar(['abriu']);
  if (pedido.apagado) return resposta(200, '<h1>Entrega / Delivery</h1><p>Arquivos removidos. Fale com o vendedor. / Files removed. Contact the seller.</p>');
  const itens = pedido.arquivos.map((a, i) => `<li><strong>${esc(a.nome)}</strong> (${(a.tamanho / 1048576).toFixed(2)} MB)<br>SHA-256: <code>${esc(a.sha256)}</code>
<form method="post" action="/p/${token}"><input type="hidden" name="arquivo" value="${i}"><p><label><input type="checkbox" name="aceito" value="sim" required> Li e aceito / I agree</label></p><button>Baixar / Download</button></form></li>`).join('');
  return resposta(200, `<h1>Entrega / Delivery</h1><p>Pedido de ${esc(pedido.cliente)} · PayPal ${esc(pedido.transacao)}</p>${ficha(pedido.resumo)}<p>${TERMOS[0]}</p><p lang="en">${TERMOS[1]}</p><ul>${itens}</ul>`);
}
