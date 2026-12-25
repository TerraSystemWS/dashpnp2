'use strict';

/**
 * avaliacao controller
 *
 * Cada jurado só lê as suas avaliações; a organização lê todas, mas não
 * avalia. Só júri avalia, sempre em nome da própria sessão (nunca do user_id que
 * vem no pedido), uma vez por inscrição, e só inscrições publicadas da
 * edição atual — as edições anteriores estão encerradas.
 */

const { createCoreController } = require('@strapi/strapi').factories;
const { JURADO, RESPONSAVEL, papelDe } = require('../../../utils/papeis');

const UID = 'api::avaliacao.avaliacao';
const INSCRICAO_UID = 'api::inscricao.inscricao';
// Valores do enum do schema; 'insuficiente' (minúscula) é a nota 1 e
// 'Insuficiente' a nota 2 — é assim que a página do júri as distingue.
const NOTAS = ['insuficiente', 'Insuficiente', 'Suficiente', 'Bom', 'Excelente'];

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

  async create(ctx) {
    const { user } = ctx.state;
    if ((await papelDe(user)) !== JURADO) return ctx.forbidden('Só o júri pode avaliar.');

    const data = ctx.request.body?.data ?? {};
    const inscricaoId = Number(data.inscricoe);
    if (!Number.isInteger(inscricaoId) || inscricaoId <= 0) return ctx.badRequest('inscricoe inválido.');
    if (!NOTAS.includes(data.notas)) return ctx.badRequest('Nota inválida.');

    const inscricao = await strapi.entityService.findOne(INSCRICAO_UID, inscricaoId, {
      fields: ['publishedAt'],
      populate: { edicoes: { fields: ['id'] } },
    });
    if (!inscricao || !inscricao.publishedAt) return ctx.notFound('Projeto não encontrado.');

    const edicao = await strapi.service(INSCRICAO_UID).edicaoAtual();
    if (!edicao || inscricao.edicoes?.id !== edicao.id) {
      return ctx.forbidden('A avaliação desta edição está encerrada.');
    }

    const existing = await strapi.db.query(UID).findOne({
      where: { user_id: user.id, inscricoe: inscricaoId },
    });
    if (existing) return ctx.badRequest('Já avaliou este projeto.');

    const avaliacao = await strapi.entityService.create(UID, {
      data: {
        notas: data.notas,
        comentario: typeof data.comentario === 'string' ? data.comentario.slice(0, 2000) : null,
        user_id: user.id,
        inscricoe: inscricaoId,
      },
    });
    ctx.body = { data: { id: avaliacao.id, attributes: { notas: avaliacao.notas, comentario: avaliacao.comentario } } };
  },

  // Uma avaliação gravada não é alterada nem apagada pela API — só no painel.
  async update(ctx) {
    return ctx.forbidden('As avaliações não podem ser alteradas.');
  },

  async delete(ctx) {
    return ctx.forbidden('As avaliações não podem ser apagadas.');
  },
}));
