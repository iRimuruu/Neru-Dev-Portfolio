// Fichas dos pedidos: um JSON no PC do vendedor, fora do repositório.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const STATUS = ['orcamento', 'sinal', 'producao', 'previa', 'pago', 'entregue', 'cancelado'];
const TEXTOS = ['cliente', 'titulo', 'email', 'discord', 'tipo', 'descricao', 'prazo', 'notas', 'sinalTransacao', 'sinalPagoEm', 'finalTransacao', 'finalPagoEm', 'aprovacao'];
const NUMEROS = ['total', 'sinalValor', 'revisoesMax', 'revisoes'];

export function abrir(dir) {
  mkdirSync(dir, { recursive: true });
  const arq = join(dir, 'painel.json');
  return {
    ler: () => existsSync(arq) ? JSON.parse(readFileSync(arq, 'utf8')) : { seq: 0, pedidos: [] },
    salvar(estado) {
      if (existsSync(arq)) copyFileSync(arq, `${arq}.bak`);
      writeFileSync(`${arq}.tmp`, JSON.stringify(estado, null, 1));
      renameSync(`${arq}.tmp`, arq);
    },
  };
}

export function atualizar(p, campos) {
  const novos = {};
  for (const k of TEXTOS) if (k in campos) novos[k] = String(campos[k]).trim();
  for (const k of NUMEROS) if (k in campos) {
    const n = Number(String(campos[k]).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) throw new Error(`Valor inválido em ${k}: ${campos[k]}`);
    novos[k] = Math.round(n * 100) / 100;
  }
  if ('status' in campos) {
    if (!STATUS.includes(campos.status)) throw new Error('Situação inválida.');
    novos.status = campos.status;
  }
  if ('moeda' in campos) novos.moeda = campos.moeda === 'BRL' ? 'BRL' : 'USD';
  if (novos.cliente === '' || novos.titulo === '') throw new Error('Cliente e título são obrigatórios.');
  return Object.assign(p, novos);
}

export function novo(estado, campos) {
  if (!String(campos.cliente ?? '').trim() || !String(campos.titulo ?? '').trim()) throw new Error('Cliente e título são obrigatórios.');
  const p = { id: estado.seq + 1, criado: new Date().toISOString(), status: 'orcamento', moeda: 'USD', total: 0, sinalValor: 0, revisoesMax: 2, revisoes: 0, sessoes: [], entregas: [] };
  for (const k of TEXTOS) p[k] = '';
  atualizar(p, campos);
  estado.seq = p.id;
  estado.pedidos.push(p);
  return p;
}

export const achar = (estado, id) => {
  const p = estado.pedidos.find(p => p.id === Number(id));
  if (!p) throw new Error('Pedido não encontrado.');
  return p;
};

export function cronometro(estado, id, acao, agora = new Date()) {
  const alvo = achar(estado, id), iso = agora.toISOString();
  // Iniciar um pedido pausa os outros: as horas nunca contam em dobro.
  for (const p of acao === 'iniciar' ? estado.pedidos : [alvo])
    for (const s of p.sessoes) if (!s.fim && !(acao === 'iniciar' && p === alvo)) s.fim = iso;
  if (acao === 'iniciar' && !alvo.sessoes.some(s => !s.fim)) alvo.sessoes.push({ inicio: iso, fim: null });
  return alvo;
}

export const segundos = (p, agora = new Date()) => Math.max(0, Math.round(p.sessoes.reduce((t, s) =>
  t + (s.minutos !== undefined ? s.minutos * 60 : (new Date(s.fim ?? agora) - new Date(s.inicio)) / 1000), 0)));

export function ajustar(p, minutos, agora = new Date()) {
  let m = Number(minutos);
  if (!Number.isFinite(m) || !m) throw new Error('Informe os minutos.');
  m = Math.max(m, -segundos(p, agora) / 60);
  p.sessoes.push({ inicio: agora.toISOString(), fim: agora.toISOString(), minutos: m });
  return p;
}

export const valorFinal = p => Math.max(0, Math.round((p.total - p.sinalValor) * 100) / 100);
export const pendente = p => Math.round(((p.sinalPagoEm ? 0 : p.sinalValor) + (p.finalPagoEm ? 0 : valorFinal(p))) * 100) / 100;
