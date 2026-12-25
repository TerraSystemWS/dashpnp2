'use strict';

/**
 * juri controller — o que cada jurado faz: avaliar por critérios e declarar
 * conflitos de interesse. Sempre em nome da própria sessão e só na edição
 * atual. Uma avaliação enviada é definitiva.
 */

const { chaveCategoria } = require('../../../utils/criterios');
const { JURADO, papelDe } = require('../../../utils/papeis');

const UID = 'api::avaliacao.avaliacao';
const INSCRICAO_UID = 'api::inscricao.inscricao';
const CONFLITO_UID = 'api::conflito-interesse.conflito-interesse';
const EDICAO_UID = 'api::edicao.edicao';

const apuramento = () => strapi.service('api::avaliacao.apuramento');
const texto = (v) => (typeof v === 'string' ? v.trim().slice(0, 2000) : '');
const trabalhoResumo = (t) => ({ id: t.id, nome_projeto: t.nome_projeto, categoria: t.categoria });

module.exports = {
  async painel(ctx) {
    const { user } = ctx.state;
    if ((await papelDe(user)) !== JURADO) return ctx.forbidden();
    const atual = await strapi.service(INSCRICAO_UID).edicaoAtual();
    const numero = Number(ctx.query.edicao);
    const edicao = Number.isInteger(numero) && numero > 0
      ? (await strapi.entityService.findMany(EDICAO_UID, { filters: { N_Edicao: numero }, publicationState: 'live', limit: 1 }))[0]
      : atual;
    if (!edicao) return ctx.notFound('Edição não encontrada.');

    const [trabalhos, avaliacoes, conflitos, distincoes] = await Promise.all([
      strapi.entityService.findMany(INSCRICAO_UID, {
        filters: { edicoes: { id: edicao.id } },
        fields: ['id', 'nome_projeto', 'categoria'],
        publicationState: 'live',
        sort: { id: 'asc' },
      }),
      strapi.entityService.findMany(UID, {
        filters: { user_id: { id: user.id }, inscricoe: { edicoes: { id: edicao.id } } },
        populate: { inscricoe: { fields: ['id'] } },
      }),
      apuramento().conflitos(edicao.id, user.id),
      apuramento().distincoes(edicao.id),
    ]);
    const vencedores = new Set(distincoes.filter((d) => d.tipo === 'vencedor').map((d) => d.inscricao?.id));

    ctx.body = {
      data: {
        edicao: edicao.N_Edicao,
        aberta: edicao.id === atual?.id && !edicao.resultados_publicados_em,
        trabalhos: trabalhos.map((t) => ({ ...trabalhoResumo(t), criterios: apuramento().criterios('categoria', t.categoria) })),
        grande_premio: trabalhos
          .filter((t) => vencedores.has(t.id))
          .map((t) => ({ ...trabalhoResumo(t), criterios: apuramento().criterios('grande_premio') })),
        avaliacoes: avaliacoes.map((a) => ({
          inscricao: a.inscricoe?.id,
          tipo: a.tipo ?? 'categoria',
          categoria: a.categoria,
          criterios: a.criterios,
          media: a.pontos == null ? null : a.pontos / 100,
          notas: a.notas,
          comentario: a.comentario,
        })),
        conflitos: conflitos.map((c) => ({ categoria: c.categoria, motivo: c.motivo })),
      },
    };
  },

  async avaliar(ctx) {
    const { user } = ctx.state;
    if ((await papelDe(user)) !== JURADO) return ctx.forbidden('Só o júri pode avaliar.');
    const { inscricaoId, notas, comentario } = ctx.request.body ?? {};
    const tipo = ctx.request.body?.tipo === 'grande_premio' ? 'grande_premio' : 'categoria';
    if (!Number.isInteger(inscricaoId) || inscricaoId <= 0) return ctx.badRequest('Trabalho inválido.');

    const trabalho = await strapi.entityService.findOne(INSCRICAO_UID, inscricaoId, {
      fields: ['publishedAt', 'categoria'],
      populate: { edicoes: { fields: ['id'] } },
    });
    if (!trabalho?.publishedAt) return ctx.notFound('Trabalho não encontrado.');
    const edicao = await strapi.service(INSCRICAO_UID).edicaoAtual();
    if (!edicao || trabalho.edicoes?.id !== edicao.id || edicao.resultados_publicados_em) {
      return ctx.forbidden('A avaliação desta edição está encerrada.');
    }

    const chaveCat = chaveCategoria(trabalho.categoria);
    const conflitos = await apuramento().conflitos(edicao.id, user.id);
    if (conflitos.some((c) => chaveCategoria(c.categoria) === chaveCat)) {
      return ctx.forbidden('Declarou conflito de interesses nesta categoria.');
    }
    if (tipo === 'grande_premio') {
      const distincoes = await apuramento().distincoes(edicao.id);
      if (!distincoes.some((d) => d.tipo === 'vencedor' && d.inscricao?.id === inscricaoId)) {
        return ctx.forbidden('O Grande Prémio é escolhido entre os vencedores das categorias.');
      }
    }

    const criterios = apuramento().criterios(tipo, trabalho.categoria);
    if (!criterios) return ctx.badRequest('Esta categoria não tem critérios definidos.');
    const validas = Array.isArray(notas) && notas.length === criterios.length && notas.every((n) => Number.isInteger(n) && n >= 1 && n <= 5);
    if (!validas) return ctx.badRequest('Dê uma nota de 1 a 5 a cada critério.');

    const chave = `${user.id}:${inscricaoId}:${tipo}:${chaveCat}`;
    const jaExiste = () => strapi.db.query(UID).findOne({ where: { chave } });
    if (await jaExiste()) return ctx.badRequest('Já avaliou este trabalho.');

    const pontos = criterios.reduce((soma, c, i) => soma + c.peso * notas[i], 0);
    try {
      await strapi.entityService.create(UID, {
        data: {
          tipo,
          chave,
          pontos,
          categoria: trabalho.categoria,
          criterios: criterios.map((c, i) => ({ ...c, nota: notas[i] })),
          comentario: texto(comentario) || null,
          user_id: user.id,
          inscricoe: inscricaoId,
        },
      });
    } catch (err) {
      if (await jaExiste()) return ctx.badRequest('Já avaliou este trabalho.');
      throw err;
    }
    ctx.body = { data: { media: pontos / 100 } };
  },

  // Regulamento, ponto VI: quem participou num trabalho não vota na categoria.
  // O jurado só declara; retirar um engano cabe à EME.
  async declararConflito(ctx) {
    const { user } = ctx.state;
    if ((await papelDe(user)) !== JURADO) return ctx.forbidden();
    const edicao = await strapi.service(INSCRICAO_UID).edicaoAtual();
    if (!edicao || edicao.resultados_publicados_em) return ctx.forbidden('A avaliação desta edição está encerrada.');

    const categoria = texto(ctx.request.body?.categoria);
    const motivo = texto(ctx.request.body?.motivo);
    if (!apuramento().criterios('categoria', categoria)) return ctx.badRequest('Categoria inválida.');
    if (!motivo) return ctx.badRequest('Explique o conflito.');

    const chave = `${edicao.id}:${user.id}:${chaveCategoria(categoria)}`;
    const jaExiste = () => strapi.db.query(CONFLITO_UID).findOne({ where: { chave } });
    if (!(await jaExiste())) {
      try {
        await strapi.entityService.create(CONFLITO_UID, { data: { jurado: user.id, edicao: edicao.id, categoria, motivo, chave } });
      } catch (err) {
        if (!(await jaExiste())) throw err;
      }
    }
    ctx.body = { data: { categoria } };
  },
};
