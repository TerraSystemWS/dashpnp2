'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { criteriosDe, chaveCategoria } = require('../src/utils/criterios');
const { taxaDaCategoria, calcularTotal } = require('../src/utils/taxas');

const CATEGORIAS = [
  'Televisão', 'Rádio', 'Design Gráfico', 'Internet e Redes Sociais', 'Mobile First', 'Campanha Integrada',
  'Responsabilidade Social e Sustentabilidade', 'Criatividade Local', 'Branding', 'Branding Activation',
  'Branded Content', 'Talento Universitário', 'Talento Jovem', 'Fotografia Publicitária e Comercial',
  'Comunicação Institucional e Relações Públicas',
];

test('todas as categorias têm taxa e critérios que somam 100%', () => {
  for (const c of CATEGORIAS) {
    assert.notStrictEqual(taxaDaCategoria(c), null, c);
    assert.strictEqual(criteriosDe(c.toUpperCase()).reduce((s, x) => s + x.peso, 0), 100, c);
    assert.ok(criteriosDe(c).filter((x) => x.desempate).length <= 1, c);
  }
});

test('a categoria compara-se sem acentos, maiúsculas nem "(nova)"', () => {
  assert.strictEqual(chaveCategoria(' MOBILE  First (nova)'), 'mobile first');
  assert.strictEqual(chaveCategoria('DESGIN GRÁFICO'), chaveCategoria('Design Gráfico'));
  assert.strictEqual(criteriosDe('Grande Prémio Palmeira'), null);
});

test('desconto de 5% só a partir de 5 trabalhos', () => {
  assert.strictEqual(calcularTotal([15000, 10000], 4).total, 25000);
  assert.strictEqual(calcularTotal([15000, 10000], 5).total, 23750);
});
