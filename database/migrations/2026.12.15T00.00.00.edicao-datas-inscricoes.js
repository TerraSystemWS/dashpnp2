'use strict';

// data_inicio/data_fim da edição passam a chamar-se inscricoes_inicio/
// inscricoes_fim: só definem o período de candidaturas (a votação não usa
// datas). Renomeia as colunas para manter os valores; corre antes da
// sincronização do schema, que de outro modo criaria colunas vazias.
const RENAMES = [
  ['data_inicio', 'inscricoes_inicio'],
  ['data_fim', 'inscricoes_fim'],
];

module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable('edicoes'))) return;
    for (const [from, to] of RENAMES) {
      const hasFrom = await knex.schema.hasColumn('edicoes', from);
      const hasTo = await knex.schema.hasColumn('edicoes', to);
      if (hasFrom && !hasTo) {
        await knex.schema.alterTable('edicoes', (t) => t.renameColumn(from, to));
      }
    }
  },
};
