'use strict';

/**
 * Taxas de inscrição do regulamento da VIII edição (ponto XV), em escudos,
 * IVA incluído. A categoria é guardada como texto na candidatura, por isso
 * a comparação ignora maiúsculas, acentos e o prefixo "Categoria".
 */

const TAXAS = {
  'televisao': 15000,
  'radio': 10000,
  'design grafico': 15000,
  'desgin grafico': 15000, // gralha que esteve no painel
  'internet e redes sociais': 10000,
  'mobile first': 25000,
  'campanha integrada': 35000,
  'responsabilidade social e sustentabilidade': 20000,
  'criatividade local': 15000,
  'branding': 25000,
  'branding activation': 35000,
  'branded content': 25000,
  'fotografia publicitaria e comercial': 25000,
  'comunicacao institucional e relacoes publicas': 25000,
  'talento universitario': 0,
  'talento jovem': 0,
};

const DESCONTO_MIN_TRABALHOS = 5;
const DESCONTO_PERCENTAGEM = 5;

const normalize = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(nova\)/g, '')
    .replace(/^\s*categoria\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();

// null = categoria sem taxa conhecida (a organização confirma o valor).
const taxaDaCategoria = (categoria) => TAXAS[normalize(categoria)] ?? null;

const descontoPercentagem = (totalTrabalhos) =>
  totalTrabalhos >= DESCONTO_MIN_TRABALHOS ? DESCONTO_PERCENTAGEM : 0;

const comDesconto = (valor, percentagem) => valor - Math.round((valor * percentagem) / 100);

/**
 * Valor a pagar. O desconto depende do número total de trabalhos inscritos
 * na edição, mas só incide sobre os que ainda estão por pagar.
 */
const calcularTotal = (taxasPorPagar, totalTrabalhos) => {
  const subtotal = taxasPorPagar.reduce((soma, t) => soma + (t ?? 0), 0);
  const percentagem = descontoPercentagem(totalTrabalhos);
  const desconto = Math.round((subtotal * percentagem) / 100);
  return { subtotal, percentagem, desconto, total: subtotal - desconto };
};

module.exports = { taxaDaCategoria, descontoPercentagem, comDesconto, calcularTotal };
