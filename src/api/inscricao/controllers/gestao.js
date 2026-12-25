'use strict';

/**
 * gestao controller
 *
 * Área da organização (EME): ver as candidaturas de uma edição e agir sobre
 * elas. Cada ação fica em registo-acao com o autor. Só a edição atual se
 * altera; as anteriores são só para consulta.
 */

const { taxaDaCategoria, descontoPercentagem, comDesconto } = require('../../../utils/taxas');
const { RESPONSAVEL, papelDe } = require('../../../utils/papeis');

const UID = 'api::inscricao.inscricao';
const REGISTO_UID = 'api::registo-acao.registo-acao';
const EDICAO_UID = 'api::edicao.edicao';

const FICHEIRO = { fields: ['id', 'name', 'ext', 'mime', 'url'] };
const POPULATE = {
  edicoes: { fields: ['N_Edicao', 'inscricoes_inicio', 'inscricoes_fim'] },
  owner: { fields: ['id'] },
  comprovativo: FICHEIRO,
};

const service = () => strapi.service(UID);

const estadoDe = (e) => {
  if (e.publishedAt) return 'aceite';
  if (e.confirmada_em) return 'confirmada';
  if (e.correcao_pedida_em) {
    if (service().expirada(e)) return 'nao_corrigida';
    return e.submetida_em ? 'aguarda' : 'em_correcao';
  }
  return e.submetida_em ? 'aguarda' : 'preparacao';
};

const estadoPagamento = (e) => {
  const estado = e.pagamento_estado ?? 'pendente';
  return estado === 'pendente' && taxaDaCategoria(e.categoria) === 0 ? 'isento' : estado;
};

// Mudou de categoria depois de pagar: quanto a taxa atual tem a mais (ou a
// menos) do que a que foi paga.
const diferencaDe = (e) => {
  const taxa = taxaDaCategoria(e.categoria);
  if (e.pagamento_estado !== 'pago' || e.taxa_paga == null || taxa === null) return 0;
  return taxa - e.taxa_paga;
};

// O que se pode fazer agora. É a mesma lista que o site usa para mostrar os
// botões e que o servidor verifica antes de executar.
const acoesPossiveis = (e, edicaoAtualId) => {
  if (!edicaoAtualId || e.edicoes?.id !== edicaoAtualId) return [];
  const estado = estadoDe(e);
  const pagamento = estadoPagamento(e);
  const acoes = [];
  if (estado === 'confirmada' || estado === 'aceite') {
    if (pagamento === 'pendente' || pagamento === 'em_verificacao') acoes.push('marcar-pago');
    if (diferencaDe(e) !== 0) acoes.push('acertar-diferenca');
  }
  if (pagamento === 'em_verificacao') acoes.push('recusar-comprovativo');
  if (estado === 'confirmada') {
    if (['pago', 'isento'].includes(pagamento) && diferencaDe(e) <= 0) acoes.push('aceitar');
    if (!service().expirada({ ...e, requer_confirmacao: true })) acoes.push('pedir-correcao');
  }
  if (e.correcao_pedida_em && !e.confirmada_em && !e.publishedAt) acoes.push('anular-correcao');
  if (estado === 'aceite') acoes.push('retirar-aceitacao');
  return acoes;
};

const COM_MOTIVO = ['recusar-comprovativo', 'pedir-correcao', 'retirar-aceitacao'];

// Trabalhos confirmados por concorrente, para o desconto por quantidade. Os
// que estão em correção já tinham sido confirmados e continuam a contar.
const contarPorDono = (entities) => {
  const total = new Map();
  for (const e of entities) {
    if ((e.confirmada_em || e.correcao_pedida_em) && e.owner) total.set(e.owner.id, (total.get(e.owner.id) ?? 0) + 1);
  }
  return total;
};

const valorDevido = (e, porDono) => {
  const taxa = taxaDaCategoria(e.categoria);
  return taxa === null ? null : comDesconto(taxa, descontoPercentagem(porDono.get(e.owner?.id) ?? 0));
};

const resumo = (e, porDono, edicaoAtualId) => ({
  id: e.id,
  nome_projeto: e.nome_projeto,
  nome_completo: e.nome_completo,
  email: e.email,
  categoria: e.categoria,
  estado: estadoDe(e),
  pagamento: estadoPagamento(e),
  valor: valorDevido(e, porDono),
  valor_pago: e.valor_pago ?? null,
  diferenca: diferencaDe(e),
  submetida_em: e.submetida_em,
  confirmada_em: e.confirmada_em,
  createdAt: e.createdAt,
  acoes: acoesPossiveis(e, edicaoAtualId),
});

const daEdicao = (edicaoId, populate = POPULATE) =>
  strapi.entityService.findMany(UID, {
    filters: { edicoes: { id: edicaoId } },
    publicationState: 'preview',
    populate,
    sort: { createdAt: 'desc' },
  });

const registar = (user, entity, acao, motivo) =>
  strapi.entityService.create(REGISTO_UID, {
    data: {
      acao,
      motivo: motivo || null,
      autor_nome: user.nome || user.username,
      autor_email: user.email,
      inscricao_id: entity.id,
      inscricao_titulo: entity.nome_projeto,
    },
  });

// Uma transferência pode pagar vários trabalhos: os que partilham o mesmo
// comprovativo são tratados em conjunto.
const mesmoComprovativo = (entity, todas) => {
  if (entity.pagamento_estado !== 'em_verificacao' || !entity.comprovativo) return [entity];
  return todas.filter(
    (e) => e.pagamento_estado === 'em_verificacao' && e.comprovativo?.id === entity.comprovativo.id
  );
};

const atualizar = (id, data) => strapi.entityService.update(UID, id, { data });

const EXECUTAR = {
  async 'marcar-pago'(entity, { todas }) {
    const porDono = contarPorDono(todas);
    const alvo = mesmoComprovativo(entity, todas);
    for (const e of alvo) {
      await atualizar(e.id, {
        pagamento_estado: 'pago',
        pagamento_motivo: null,
        // Com comprovativo, vale a taxa da altura em que foi enviado.
        taxa_paga: e.taxa_paga ?? taxaDaCategoria(e.categoria),
        valor_pago: e.valor_comprovativo ?? valorDevido(e, porDono),
      });
    }
    return { alvo };
  },

  // O acerto faz-se fora da plataforma; aqui fica registado o novo valor.
  async 'acertar-diferenca'(entity, { todas }) {
    await atualizar(entity.id, {
      taxa_paga: taxaDaCategoria(entity.categoria),
      valor_pago: valorDevido(entity, contarPorDono(todas)),
    });
    return { alvo: [entity] };
  },

  async 'recusar-comprovativo'(entity, { todas, motivo }) {
    const alvo = mesmoComprovativo(entity, todas);
    for (const e of alvo) {
      await atualizar(e.id, { pagamento_estado: 'pendente', pagamento_motivo: motivo, valor_comprovativo: null, taxa_paga: null });
    }
    return {
      alvo,
      email: {
        assunto: 'Comprovativo de pagamento recusado',
        texto: [
          `Não foi possível validar o comprovativo de pagamento de: ${alvo.map((e) => e.nome_projeto).join(', ')}.`,
          `Motivo: ${motivo}`,
          'Envie um novo comprovativo na página de pagamento.',
        ],
        link: ['/inscricao/pagamento', 'Abrir a página de pagamento'],
      },
    };
  },

  async aceitar(entity) {
    await atualizar(entity.id, { publishedAt: new Date() });
    return { alvo: [entity] };
  },

  async 'retirar-aceitacao'(entity) {
    await atualizar(entity.id, { publishedAt: null });
    return { alvo: [entity] };
  },

  // Volta a abrir a candidatura; o concorrente corrige, submete e confirma
  // outra vez. O pagamento não é tocado.
  async 'pedir-correcao'(entity, { motivo }) {
    await atualizar(entity.id, {
      correcao_nota: motivo,
      correcao_pedida_em: new Date(),
      requer_confirmacao: true,
      submetida_em: null,
      confirmada_em: null,
      confirmacao_token: null,
    });
    const prazo = service().prazo({ ...entity, requer_confirmacao: true });
    const dia = prazo?.toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Atlantic/Cape_Verde' });
    return {
      alvo: [entity],
      email: {
        assunto: 'A sua candidatura precisa de uma correção',
        texto: [
          `A organização pediu uma correção à candidatura "${entity.nome_projeto}":`,
          motivo,
          `Corrija, submeta e confirme novamente a candidatura${dia ? ` até ${dia}` : ''}.`,
        ],
        link: [`/inscricao/${entity.url}`, 'Abrir a candidatura'],
      },
    };
  },

  // A organização aceita a candidatura tal como está, sem esperar mais.
  async 'anular-correcao'(entity) {
    const agora = new Date();
    await atualizar(entity.id, {
      correcao_nota: null,
      correcao_pedida_em: null,
      submetida_em: entity.submetida_em ?? agora,
      confirmada_em: agora,
      confirmacao_token: null,
    });
    return { alvo: [entity] };
  },
};

const soResponsavel = async (ctx) => (await papelDe(ctx.state.user)) === RESPONSAVEL;

module.exports = {
  async listar(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const atual = await service().edicaoAtual();
    const numero = Number(ctx.query.edicao);
    let edicao = atual;
    if (Number.isInteger(numero) && numero > 0) {
      [edicao] = await strapi.entityService.findMany(EDICAO_UID, { filters: { N_Edicao: numero }, limit: 1 });
    }
    if (!edicao) return ctx.notFound('Edição não encontrada.');

    const entities = await daEdicao(edicao.id);
    const porDono = contarPorDono(entities);
    ctx.body = {
      data: { edicao: edicao.N_Edicao, candidaturas: entities.map((e) => resumo(e, porDono, atual?.id)) },
    };
  },

  async detalhe(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id)) return ctx.notFound();
    const entity = await strapi.entityService.findOne(UID, id, {
      populate: { ...POPULATE, equipa: true, fileLink: { populate: { ficheiro: FICHEIRO } } },
    });
    if (!entity) return ctx.notFound();

    const atual = await service().edicaoAtual();
    const todas = entity.edicoes ? await daEdicao(entity.edicoes.id) : [entity];
    const historico = await strapi.entityService.findMany(REGISTO_UID, {
      filters: { inscricao_id: id },
      sort: { createdAt: 'desc' },
    });
    const { confirmacao_token, owner, edicoes, ...campos } = entity;
    ctx.body = {
      data: {
        ...campos,
        ...resumo(entity, contarPorDono(todas), atual?.id),
        edicao: edicoes?.N_Edicao ?? null,
        mesma_transferencia: mesmoComprovativo(entity, todas)
          .filter((e) => e.id !== id)
          .map((e) => ({ id: e.id, nome_projeto: e.nome_projeto })),
        historico: historico.map((h) => ({
          id: h.id, acao: h.acao, motivo: h.motivo, autor: h.autor_nome, em: h.createdAt,
        })),
      },
    };
  },

  async executar(ctx) {
    if (!(await soResponsavel(ctx))) return ctx.forbidden();
    const { acao } = ctx.params;
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id) || !Object.hasOwn(EXECUTAR, acao)) return ctx.notFound();

    const motivo = typeof ctx.request.body?.motivo === 'string' ? ctx.request.body.motivo.trim().slice(0, 2000) : '';
    if (COM_MOTIVO.includes(acao) && !motivo) return ctx.badRequest('Escreva o motivo.');

    const entity = await strapi.entityService.findOne(UID, id, {
      populate: { ...POPULATE, equipa: true, fileLink: true },
    });
    if (!entity) return ctx.notFound();
    const atual = await service().edicaoAtual();
    if (!acoesPossiveis(entity, atual?.id).includes(acao)) {
      return ctx.badRequest('Esta ação já não é possível. Atualize a página.');
    }
    if (acao === 'anular-correcao') {
      const missing = service().missingFields(entity);
      if (missing.length) return ctx.badRequest(`A candidatura está incompleta: ${missing.join(', ')}.`);
    }

    if (acao === 'retirar-aceitacao' && (await strapi.db.query('api::distincao.distincao').count({ where: { inscricao: id } }))) {
      return ctx.badRequest('Este trabalho tem distinções. Retire-as primeiro em Resultados.');
    }

    const { alvo, email } = await EXECUTAR[acao](entity, { todas: await daEdicao(atual.id), motivo });
    for (const e of alvo) await registar(ctx.state.user, e, acao, motivo);

    // A ação já ficou gravada; se o email falhar, avisa-se quem a fez.
    let emailEnviado = null;
    if (email && entity.email) {
      try {
        await service().sendAviso(entity.email, email);
        emailEnviado = true;
      } catch (err) {
        strapi.log.error(`Erro ao enviar aviso (${acao}) da candidatura ${id}:`, err);
        emailEnviado = false;
      }
    }
    ctx.body = { data: { atualizadas: alvo.length, email_enviado: emailEnviado } };
  },
};
