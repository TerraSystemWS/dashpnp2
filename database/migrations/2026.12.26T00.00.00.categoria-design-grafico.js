'use strict';

// Corrige a gralha "DESGIN GRÁFICO" na categoria da edição e nas candidaturas
// que já a tenham escolhido (a categoria é guardada como texto).
module.exports = {
  async up(knex) {
    for (const [tabela, coluna] of [['components_categoria_categorias', 'titulo'], ['inscricoes', 'categoria']]) {
      if (!(await knex.schema.hasTable(tabela))) continue;
      await knex(tabela).where(coluna, 'like', '%DESGIN%').update({ [coluna]: knex.raw('replace(??, ?, ?)', [coluna, 'DESGIN', 'DESIGN']) });
    }
  },
};
