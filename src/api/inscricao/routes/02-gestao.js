'use strict';

/**
 * Gestão das candidaturas pela organização (papel "responsavel").
 */

module.exports = {
  routes: [
    { method: 'GET', path: '/gestao/inscricoes', handler: 'gestao.listar' },
    { method: 'GET', path: '/gestao/inscricoes/:id', handler: 'gestao.detalhe' },
    { method: 'POST', path: '/gestao/inscricoes/:id/:acao', handler: 'gestao.executar' },
  ],
};
