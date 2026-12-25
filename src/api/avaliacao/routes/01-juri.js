'use strict';

/**
 * Avaliação por critérios (jurados), resultados (EME) e vencedores (público).
 */

module.exports = {
  routes: [
    { method: 'GET', path: '/juri/painel', handler: 'juri.painel' },
    { method: 'POST', path: '/juri/avaliacoes', handler: 'juri.avaliar' },
    { method: 'POST', path: '/juri/conflitos', handler: 'juri.declararConflito' },
    { method: 'GET', path: '/gestao/resultados', handler: 'resultados.listar' },
    { method: 'POST', path: '/gestao/resultados/distincoes', handler: 'resultados.atribuir' },
    { method: 'DELETE', path: '/gestao/resultados/distincoes/:id', handler: 'resultados.retirar' },
    { method: 'POST', path: '/gestao/resultados/publicar', handler: 'resultados.publicar' },
    { method: 'DELETE', path: '/gestao/conflitos/:id', handler: 'resultados.retirarConflito' },
    // Público: só devolve o que a EME já publicou.
    { method: 'GET', path: '/vencedores', handler: 'resultados.vencedores', config: { auth: false } },
  ],
};
