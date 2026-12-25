'use strict';

/**
 * avaliacao controller
 *
 * Só leitura: cada jurado lê as suas avaliações e a organização lê todas.
 * Avaliar, conflitos de interesse e resultados estão em juri.js e
 * resultados.js.
 */

const { createCoreController } = require('@strapi/strapi').factories;
const { JURADO, RESPONSAVEL, papelDe } = require('../../../utils/papeis');

const UID = 'api::avaliacao.avaliacao';

module.exports = createCoreController(UID, ({ strapi }) => ({
  async find(ctx) {
    const papel = await papelDe(ctx.state.user);
    if (papel === RESPONSAVEL) return super.find(ctx);
    if (papel !== JURADO) return ctx.forbidden();

    await this.validateQuery(ctx);
    const query = await this.sanitizeQuery(ctx);
    const { results, pagination } = await strapi.service(UID).find({
      ...query,
      filters: { $and: [query.filters ?? {}, { user_id: { id: ctx.state.user.id } }] },
    });
    return this.transformResponse(await this.sanitizeOutput(results, ctx), { pagination });
  },

  async findOne(ctx) {
    const papel = await papelDe(ctx.state.user);
    if (papel === RESPONSAVEL) return super.findOne(ctx);
    if (papel !== JURADO) return ctx.forbidden();
    const minha = await strapi.db.query(UID).findOne({ where: { id: ctx.params.id, user_id: ctx.state.user.id } });
    return minha ? super.findOne(ctx) : ctx.notFound();
  },

  // Avalia-se por critérios em POST /juri/avaliacoes.
  async create(ctx) {
    return ctx.forbidden('Atualize a página para avaliar.');
  },

  // Uma avaliação gravada não é alterada nem apagada pela API — só no painel.
  async update(ctx) {
    return ctx.forbidden('As avaliações não podem ser alteradas.');
  },

  async delete(ctx) {
    return ctx.forbidden('As avaliações não podem ser apagadas.');
  },
}));
