'use strict';

// Período de votação pública com datas próprias. Cria as colunas (a
// sincronização do schema corre depois e já as encontra) e preenche a VIII
// edição: votação a partir de 1/02/2027 (data provisória, muda-se no painel)
// e candidaturas a partir de 1/01/2027, como diz o regulamento.
// Meio-dia UTC: só o dia conta, e assim é o mesmo em qualquer fuso.
module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable('edicoes'))) return;
    for (const column of ['votacao_inicio', 'votacao_fim']) {
      if (!(await knex.schema.hasColumn('edicoes', column))) {
        await knex.schema.alterTable('edicoes', (t) => t.datetime(column, { useTz: false, precision: 6 }));
      }
    }
    await knex('edicoes').where({ n_edicao: 8 }).whereNull('votacao_inicio').update({ votacao_inicio: '2027-02-01 12:00:00' });
    if (await knex.schema.hasColumn('edicoes', 'inscricoes_inicio')) {
      await knex('edicoes')
        .where({ n_edicao: 8 })
        .where('inscricoes_inicio', '<', '2027-01-01 01:00:00')
        .update({ inscricoes_inicio: '2027-01-01 12:00:00' });
    }
  },
};
