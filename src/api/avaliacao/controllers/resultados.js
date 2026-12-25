'use strict';

/**
 * resultados controller — a EME vê o apuramento, regista as distinções que o
 * júri decidiu e publica-as. Nada aparece no site antes de ser publicado, e
 * o que está publicado não se altera sem o retirar primeiro.
 */

const { chaveCategoria } = require('../../../utils/criterios');
const { RESPONSAVEL, papelDe } = require('../../../utils/papeis');

const INSCRICAO_UID = 'api::inscricao.inscricao';
const EDICAO_UID = 'api::edicao.edicao';
const DISTINCAO_UID = 'api::distincao.distincao';
const CONFLITO_UID = 'api::conflito-interesse.conflito-interesse';

const TIPOS = ['finalista', 'mencao_honrosa', 'vencedor', 'grande_premio', 'premio_publico'];
const CAMPO = { finalistas: 'finalistas_publicados_em', resultados: 'resultados_publicados_em' };
const campoDe = (tipo) => (tipo === 'finalista' ? CAMPO.finalistas : CAMPO.resultados);

const apuramento = () => strapi.service('api::avaliacao.apuramento');
const edicaoAtual = () => strapi.service(INSCRICAO_UID).edicaoAtual();
const soResponsavel = async (ctx) => (await papelDe(ctx.state.user)) === RESPONSAVEL;

const edicaoPedida = async (ctx) => {
  const numero = Number(ctx.query.edicao);
  if (!Number.isInteger(numero) || numero <= 0) return edicaoAtual();
  const [edicao] = await strapi.entityService.findMany(EDICAO_UID, {
    filters: { N_Edicao: numero },
    publicationState: 'live',
    limit: 1,
  });
  return edicao ?? null;
};

const registar = (user, acao, trabalho) =>
  strapi.entityService.create('api::registo-acao.registo-acao', {
    data: {
      acao,
      autor_nome: user.nome || user.username,
      autor_email: user.email,
      inscricao_id: trabalho?.id ?? null,
      inscricao_titulo: trabalho?.nome_projeto ?? null,
    },
  });

// Porque é que este trabalho não pode receber a distinção (null = pode).
const impedimento = (tipo, id, r) => {
  const tem = (t) => r.distincoes.some((d) => d.tipo === t && d.inscricao === id);
  if (tem(tipo)) return 'O trabalho já tem esta distinção.';

  if (tipo === 'vencedor') {
    const grupo = r.categorias.find((c) => c.trabalhos.some((t) => t.id === id));
    const trabalho = grupo.trabalhos.find((t) => t.id === id);
    if (!trabalho.premiavel) return 'Só pode ser premiado um trabalho com média de 4 ou mais.';
    if (trabalho.posicao !== 1) return 'Há um trabalho com melhor classificação nesta categoria.';
    const ids = grupo.trabalhos.map((t) => t.id);
    if (r.distincoes.some((d) => d.tipo === 'vencedor' && ids.includes(d.inscricao))) return 'Esta categoria já tem vencedor.';
  }
  if (tipo === 'grande_premio') {
    const trabalho = r.grande_premio.find((t) => t.id === id);
    if (!trabalho) return 'O Grande Prémio é escolhido entre os vencedores das categorias.';
    if (!trabalho.premiavel) return 'Só pode ser premiado um trabalho com média de 4 ou mais.';
    if (trabalho.posicao !== 1) return 'Há um trabalho com melhor classificação para o Grande Prémio.';
    if (r.distincoes.some((d) => d.tipo === tipo)) return 'O Grande Prémio já foi atribuído.';
  }
  if (tipo === 'premio_publico') {
    const votos = r.votos.find((v) => v.id === id)?.votos ?? 0;
    if (!votos || votos < r.votos[0].votos) return 'O Prémio Público é do trabalho mais votado.';
    if (r.distincoes.some((d) => d.tipo === tipo)) return 'O Prémio Público já foi atribuído.';
  }
  return null;
};

module.exports = {
  async listar(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const edicao = await edicaoPedida(ctx);
    if (!edicao) return ctx.notFound('Edição não encontrada.');
    const atual = await edicaoAtual();
    ctx.body = {
      data: {
        edicao: edicao.N_Edicao,
        editavel: edicao.id === atual?.id,
        votacao_encerrada: strapi.service(INSCRICAO_UID).votacaoEstado(edicao) === 'encerrada',
        finalistas_publicados_em: edicao.finalistas_publicados_em ?? null,
        resultados_publicados_em: edicao.resultados_publicados_em ?? null,
        ...(await apuramento().apurar(edicao.id)),
      },
    };
  },

  async atribuir(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const { inscricaoId, tipo } = ctx.request.body ?? {};
    if (!TIPOS.includes(tipo) || !Number.isInteger(inscricaoId)) return ctx.badRequest('Pedido inválido.');
    const edicao = await edicaoAtual();
    if (!edicao) return ctx.notFound('Edição não encontrada.');
    if (edicao[campoDe(tipo)]) return ctx.badRequest('Já está publicado. Retire primeiro a publicação.');
    if (tipo === 'premio_publico' && strapi.service(INSCRICAO_UID).votacaoEstado(edicao) !== 'encerrada') {
      return ctx.badRequest('A votação pública ainda não encerrou.');
    }

    const r = await apuramento().apurar(edicao.id);
    const trabalho = r.categorias.flatMap((c) => c.trabalhos).find((t) => t.id === inscricaoId);
    if (!trabalho) return ctx.notFound('Trabalho não encontrado nesta edição.');
    const motivo = impedimento(tipo, inscricaoId, r);
    if (motivo) return ctx.badRequest(motivo);

    // Um só vencedor por categoria, um Grande Prémio e um Prémio Público.
    const unico = { vencedor: chaveCategoria(trabalho.categoria), grande_premio: '', premio_publico: '' }[tipo] ?? inscricaoId;
    const chave = `${edicao.id}:${tipo}:${unico}`;
    try {
      await strapi.entityService.create(DISTINCAO_UID, {
        data: { edicao: edicao.id, inscricao: inscricaoId, categoria: trabalho.categoria, tipo, chave },
      });
    } catch (err) {
      if (await strapi.db.query(DISTINCAO_UID).findOne({ where: { chave } })) return ctx.badRequest('Esta distinção já foi atribuída.');
      throw err;
    }
    await registar(ctx.state.user, `atribuir-${tipo}`, trabalho);
    ctx.body = { data: { ok: true } };
  },

  async retirar(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const id = Number(ctx.params.id);
    const edicao = await edicaoAtual();
    const distincoes = edicao ? await apuramento().distincoes(edicao.id) : [];
    const distincao = distincoes.find((d) => d.id === id);
    if (!distincao) return ctx.notFound();
    if (edicao[campoDe(distincao.tipo)]) return ctx.badRequest('Já está publicado. Retire primeiro a publicação.');
    if (distincao.tipo === 'vencedor' && distincoes.some((d) => d.tipo === 'grande_premio' && d.inscricao?.id === distincao.inscricao?.id)) {
      return ctx.badRequest('Este trabalho tem o Grande Prémio. Retire-o primeiro.');
    }
    await strapi.entityService.delete(DISTINCAO_UID, id);
    await registar(ctx.state.user, `retirar-${distincao.tipo}`, distincao.inscricao);
    ctx.body = { data: { ok: true } };
  },

  async publicar(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const { fase, publicar } = ctx.request.body ?? {};
    if (!Object.hasOwn(CAMPO, fase) || typeof publicar !== 'boolean') return ctx.badRequest('Pedido inválido.');
    const edicao = await edicaoAtual();
    if (!edicao) return ctx.notFound('Edição não encontrada.');
    if (publicar) {
      // Só no fim da edição: antes disso, publicar influenciava a votação.
      if (strapi.service(INSCRICAO_UID).votacaoEstado(edicao) !== 'encerrada') {
        return ctx.badRequest(
          edicao.votacao_fim
            ? 'Só se pode publicar depois de a votação pública encerrar.'
            : 'Só se pode publicar depois de a votação pública encerrar. Falta definir a data de fim da votação na edição.'
        );
      }
      const distincoes = await apuramento().distincoes(edicao.id);
      if (!distincoes.some((d) => campoDe(d.tipo) === CAMPO[fase])) return ctx.badRequest('Ainda não há nada para publicar.');
    }
    await strapi.entityService.update(EDICAO_UID, edicao.id, { data: { [CAMPO[fase]]: publicar ? new Date() : null } });
    await registar(ctx.state.user, `${publicar ? 'publicar' : 'despublicar'}-${fase}`);
    ctx.body = { data: { ok: true } };
  },

  async retirarConflito(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const edicao = await edicaoAtual();
    if (edicao?.resultados_publicados_em) return ctx.badRequest('Os resultados já estão publicados.');
    const conflito = (edicao ? await apuramento().conflitos(edicao.id) : []).find((c) => c.id === Number(ctx.params.id));
    if (!conflito) return ctx.notFound();
    await strapi.entityService.delete(CONFLITO_UID, conflito.id);
    await registar(ctx.state.user, 'retirar-conflito');
    ctx.body = { data: { ok: true } };
  },

  async vencedores(ctx) {
    const edicao = await edicaoPedida(ctx);
    if (!edicao) return ctx.notFound('Edição não encontrada.');
    const visiveis = (edicao.finalistas_publicados_em || edicao.resultados_publicados_em ? await apuramento().distincoes(edicao.id) : [])
      .filter((d) => d.inscricao?.publishedAt && edicao[campoDe(d.tipo)]);
    ctx.body = {
      data: {
        edicao: edicao.N_Edicao,
        finalistas_publicados: !!edicao.finalistas_publicados_em,
        resultados_publicados: !!edicao.resultados_publicados_em,
        distincoes: visiveis.map((d) => ({
          tipo: d.tipo,
          id: d.inscricao.id,
          nome_projeto: d.inscricao.nome_projeto,
          nome_completo: d.inscricao.nome_completo,
          categoria: d.inscricao.categoria,
        })),
      },
    };
  },
};
