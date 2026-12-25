'use strict';

/**
 * inscricao controller
 *
 * As rotas "core" (find/findOne) ficam só para leitura pública das
 * inscrições publicadas (páginas /projetos). Tudo o que é do candidato
 * passa pelas rotas /inscricoes/mine/*, que exigem sessão e só tocam em
 * inscrições cujo `owner` é o utilizador autenticado.
 */

const crypto = require('crypto');
const { createCoreController } = require('@strapi/strapi').factories;
const { taxaDaCategoria, descontoPercentagem, comDesconto, calcularTotal } = require('../../../utils/taxas');
const { JURADO, RESPONSAVEL, papelDe } = require('../../../utils/papeis');

const UID = 'api::inscricao.inscricao';

// Campos que o candidato pode editar (os três passos do formulário).
// email/owner/url/code/publishedAt nunca vêm do cliente.
const EDITABLE_FIELDS = [
  'nome_completo', 'responsavel', 'NIF', 'sede', 'telefone',
  'categoria', 'nome_projeto', 'con_criativo',
  'coord_prod', 'dir_foto', 'dir_art', 'realizador', 'autor_jingle',
  'designer', 'editor', 'outras_consideracoes',
  'data_producao', 'data_divulgacao', 'data_apresentacao_publica',
];

const EDICAO_POPULATE = { edicoes: { fields: ['inscricoes_inicio', 'inscricoes_fim'] } };

// Listas vindas do cliente: só strings curtas, sem campos extra.
const cleanStr = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const sanitizeMeios = (value) =>
  Array.isArray(value) ? [...new Set(value.map((m) => cleanStr(m, 60)).filter(Boolean))].slice(0, 20) : [];
const sanitizeEquipa = (value) =>
  Array.isArray(value)
    ? value
        .map((m) => ({ nome: cleanStr(m?.nome, 120), funcao: cleanStr(m?.funcao, 120) }))
        .filter((m) => m.nome)
        .slice(0, 40)
    : [];

const FILE_POPULATE = {
  ...EDICAO_POPULATE,
  equipa: true,
  fileLink: { populate: { ficheiro: { fields: ['id', 'name', 'hash', 'ext', 'mime', 'url'] } } },
};

// Júri e organização veem a ficha completa e os documentos privados.
const isReservado = (papel) => papel === JURADO || papel === RESPONSAVEL;

// O prazo não é guardado — vem da inscricoes_fim da edição (ver service.prazo).
const withPrazo = (entity) => {
  const { edicoes, requer_confirmacao, confirmacao_token, owner, taxa_paga, valor_pago, valor_comprovativo, ...rest } = entity;
  return { ...rest, expira_em: service().prazo(entity)?.toISOString() ?? null };
};

// Formato { id, attributes } igual ao resto da API, para o frontend não mudar.
const toResponse = (entity) => {
  if (!entity) return null;
  const { id, fileLink, ...rest } = withPrazo(entity);
  return {
    id,
    attributes: {
      ...rest,
      fileLink: (fileLink ?? []).map((f) => ({
        id: f.id,
        titulo: f.titulo,
        publico: f.publico,
        ficheiro: { data: f.ficheiro ? { id: f.ficheiro.id, attributes: f.ficheiro } : null },
      })),
    },
  };
};

// Documentos marcados como não públicos (BI, NIF, comprovativos…) só
// aparecem ao júri — tira-os da resposta para o público.
const stripPrivateFiles = (item) => {
  const files = item?.attributes?.fileLink;
  if (Array.isArray(files)) {
    item.attributes.fileLink = files.filter((f) => f.publico === true);
  }
  return item;
};

// Depois de submetida (à espera de confirmação ou confirmada) ou aceite
// pela organização, a candidatura deixa de poder ser alterada.
const lockedReason = (entity) => {
  if (entity.publishedAt) return 'A candidatura já foi aceite e não pode ser alterada.';
  if (entity.submetida_em) return 'A candidatura já foi submetida e não pode ser alterada.';
  if (service().expirada(entity)) return 'O prazo de candidaturas desta edição terminou.';
  return null;
};

const service = () => strapi.service(UID);
const uploads = () => strapi.service('api::chunked-upload.chunked-upload');

// Candidaturas confirmadas do utilizador na edição atual, com a taxa e o
// estado do pagamento. Só se paga depois de confirmar: as não confirmadas
// são eliminadas no fim do prazo.
// Em correção também conta: já tinha sido confirmada e mantém o pagamento e o
// lugar no desconto por quantidade.
const JA_CONFIRMADA = { $or: [{ confirmada_em: { $notNull: true } }, { correcao_pedida_em: { $notNull: true } }] };
const candidaturasAPagar = async (user, edicao) => {
  const entities = await strapi.entityService.findMany(UID, {
    filters: { owner: { id: user.id }, edicoes: { id: edicao.id }, ...JA_CONFIRMADA },
    fields: ['id', 'url', 'nome_projeto', 'categoria', 'pagamento_estado', 'pagamento_motivo'],
    publicationState: 'preview',
    sort: { createdAt: 'asc' },
  });
  return entities.map((e) => {
    const taxa = taxaDaCategoria(e.categoria);
    return {
      id: e.id,
      url: e.url,
      nome_projeto: e.nome_projeto,
      categoria: e.categoria,
      taxa,
      // Quem já pagou não passa a isento se uma correção mudar a categoria.
      estado: taxa === 0 && (e.pagamento_estado ?? 'pendente') === 'pendente' ? 'isento' : e.pagamento_estado ?? 'pendente',
      motivo: e.pagamento_estado === 'pendente' ? e.pagamento_motivo : null,
    };
  });
};

// Grande Prémio Palmeira e Prémio Público são atribuídos pelo júri/público
// entre os concorrentes — não são categorias em que se possa inscrever.
const normalize = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isCategoriaCandidatavel = (titulo) => !/grande premio|premio publico/.test(normalize(titulo));

// Devolve a inscrição só se for do utilizador; caso contrário, null
// (o controller responde 404, sem revelar se o url existe).
const findMine = async (ctx, populate = EDICAO_POPULATE) => {
  const [entity] = await strapi.entityService.findMany(UID, {
    filters: { url: ctx.params.url, owner: { id: ctx.state.user.id } },
    publicationState: 'preview',
    populate,
    limit: 1,
  });
  return entity ?? null;
};

module.exports = createCoreController(UID, ({ strapi }) => ({
  // Só inscrições publicadas, para todos (a organização usa /gestao). Sem isto, `publicationState=preview`
  // na query expunha os rascunhos a qualquer pessoa.
  async find(ctx) {
    ctx.query = { ...ctx.query, publicationState: 'live' };
    if (isReservado(await papelDe(ctx.state.user))) return super.find(ctx);

    const res = await super.find(ctx);
    (res?.data ?? []).forEach(stripPrivateFiles);
    return res;
  },

  // O findOne core devolve rascunhos por ID — aqui só as publicadas.
  async findOne(ctx) {
    const entity = await strapi.entityService.findOne(UID, ctx.params.id, { fields: ['publishedAt'] });
    if (!entity || !entity.publishedAt) return ctx.notFound();
    const res = await super.findOne(ctx);
    if (!isReservado(await papelDe(ctx.state.user))) stripPrivateFiles(res?.data);
    return res;
  },

  // Dados de contacto do candidato (campos privados) dos trabalhos aceites — só
  // para o júri e a organização.
  async ficha(ctx) {
    if (!isReservado(await papelDe(ctx.state.user))) return ctx.forbidden();
    const entity = await strapi.entityService.findOne(UID, ctx.params.id, {
      fields: ['nome_completo', 'responsavel', 'NIF', 'email', 'sede', 'telefone', 'publishedAt'],
    });
    if (!entity?.publishedAt) return ctx.notFound();
    ctx.body = { data: entity };
  },

  async mineList(ctx) {
    const entities = await strapi.entityService.findMany(UID, {
      filters: { owner: { id: ctx.state.user.id } },
      fields: ['url', 'nome_projeto', 'categoria', 'publishedAt', 'createdAt', 'updatedAt', 'submetida_em', 'confirmada_em', 'requer_confirmacao', 'pagamento_estado', 'correcao_pedida_em'],
      populate: EDICAO_POPULATE,
      publicationState: 'preview',
      sort: { createdAt: 'desc' },
    });
    ctx.body = { data: entities.map(withPrazo) };
  },

  async mineCreate(ctx) {
    const { user } = ctx.state;
    if (!user.confirmed) return ctx.forbidden('Confirme o seu email antes de criar uma candidatura.');

    const edicao = await service().edicaoAtual();
    if (!edicao) return ctx.forbidden('Não há nenhuma edição com candidaturas abertas.');
    if (service().porAbrir(edicao)) {
      const dia = service().abertura(edicao).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Atlantic/Cape_Verde' });
      return ctx.forbidden(`As candidaturas para a ${edicao.N_Edicao}ª edição abrem a ${dia}.`);
    }
    if (service().expirada({ requer_confirmacao: true, edicoes: edicao })) {
      return ctx.forbidden(`As candidaturas para a ${edicao.N_Edicao}ª edição já terminaram.`);
    }

    const entity = await strapi.entityService.create(UID, {
      data: {
        url: crypto.randomUUID(),
        owner: user.id,
        email: user.email,
        nome_completo: user.nome || null,
        edicoes: edicao.id,
        requer_confirmacao: true,
        publishedAt: null,
      },
      fields: ['url'],
    });
    ctx.body = { data: { id: entity.id, url: entity.url } };
  },

  async mineFindOne(ctx) {
    const entity = await findMine(ctx, FILE_POPULATE);
    if (!entity) return ctx.notFound();
    ctx.body = { data: toResponse(entity) };
  },

  async mineUpdate(ctx) {
    const entity = await findMine(ctx);
    if (!entity) return ctx.notFound();
    const locked = lockedReason(entity);
    if (locked) return ctx.forbidden(locked);

    const body = ctx.request.body?.data ?? {};
    const data = {};
    for (const key of EDITABLE_FIELDS) {
      if (key in body) data[key] = body[key];
    }
    if ('meios_divulgacao' in body) data.meios_divulgacao = sanitizeMeios(body.meios_divulgacao);
    if ('equipa' in body) data.equipa = sanitizeEquipa(body.equipa);
    data.email = ctx.state.user.email;
    if (data.categoria && !isCategoriaCandidatavel(data.categoria)) {
      return ctx.badRequest('Não é possível candidatar-se a esta categoria.');
    }

    const updated = await strapi.entityService.update(UID, entity.id, { data, populate: FILE_POPULATE });
    ctx.body = { data: toResponse(updated) };
  },

  async mineAttachFiles(ctx) {
    const entity = await findMine(ctx, FILE_POPULATE);
    if (!entity) return ctx.notFound();
    const locked = lockedReason(entity);
    if (locked) return ctx.forbidden(locked);

    const fileIds = ctx.request.body?.fileIds;
    if (!Array.isArray(fileIds) || fileIds.length === 0 || !fileIds.every(Number.isInteger)) {
      return ctx.badRequest('fileIds inválido.');
    }
    const files = await uploads().findOwnUnattachedFiles(fileIds, ctx.state.user.id);
    if (!files) return ctx.forbidden('Só pode associar ficheiros que carregou.');

    const fileLink = [
      ...(entity.fileLink ?? []).map((f) => ({ titulo: f.titulo, publico: f.publico, ficheiro: f.ficheiro?.id ?? null })),
      ...files.map((f) => ({ titulo: f.name, publico: false, ficheiro: f.id })),
    ];
    const updated = await strapi.entityService.update(UID, entity.id, { data: { fileLink }, populate: FILE_POPULATE });
    ctx.body = { data: toResponse(updated) };
  },

  async mineDeleteFile(ctx) {
    const entity = await findMine(ctx, FILE_POPULATE);
    if (!entity) return ctx.notFound();
    const locked = lockedReason(entity);
    if (locked) return ctx.forbidden(locked);

    const fileId = Number(ctx.params.fileId);
    const current = entity.fileLink ?? [];
    const target = current.find((f) => f.ficheiro?.id === fileId);
    if (!target) return ctx.notFound();

    const fileLink = current
      .filter((f) => f !== target)
      .map((f) => ({ titulo: f.titulo, publico: f.publico, ficheiro: f.ficheiro?.id ?? null }));
    const updated = await strapi.entityService.update(UID, entity.id, { data: { fileLink }, populate: FILE_POPULATE });

    // Só depois de desligar da inscrição é que o ficheiro é apagado do Media Library.
    const file = await strapi.entityService.findOne('plugin::upload.file', fileId);
    if (file) await strapi.plugin('upload').service('upload').remove(file);

    ctx.body = { data: toResponse(updated) };
  },

  // "Concluir inscrição": bloqueia a candidatura e envia ao dono o email
  // para atestar os dados e confirmar a participação.
  async mineSubmit(ctx) {
    const entity = await findMine(ctx, FILE_POPULATE);
    if (!entity) return ctx.notFound();
    const locked = lockedReason(entity);
    if (locked) return ctx.forbidden(locked);
    if (service().expirada(entity)) {
      return ctx.forbidden('O prazo de candidaturas desta edição terminou.');
    }

    const missing = service().missingFields(entity);
    if (missing.length) return ctx.badRequest('Faltam campos obrigatórios.', { missing });

    const { token, hash } = service().newConfirmationToken();
    const updated = await strapi.entityService.update(UID, entity.id, {
      data: { submetida_em: new Date(), confirmacao_token: hash },
      populate: FILE_POPULATE,
    });
    try {
      await service().sendConfirmationEmail(updated, ctx.state.user.email, token);
    } catch (err) {
      strapi.log.error('Erro ao enviar email de confirmação da candidatura:', err);
    }
    ctx.body = { data: toResponse(updated) };
  },

  async mineResend(ctx) {
    const entity = await findMine(ctx);
    if (!entity) return ctx.notFound();
    if (!entity.submetida_em || entity.confirmada_em) return ctx.badRequest('Não há confirmação pendente.');

    const { token, hash } = service().newConfirmationToken();
    const updated = await strapi.entityService.update(UID, entity.id, { data: { confirmacao_token: hash }, populate: EDICAO_POPULATE });
    try {
      await service().sendConfirmationEmail(updated, ctx.state.user.email, token);
    } catch (err) {
      strapi.log.error('Erro ao reenviar email de confirmação da candidatura:', err);
      return ctx.internalServerError('Não foi possível enviar o email.');
    }
    ctx.body = { data: { ok: true } };
  },

  // Página de pagamento: o que falta pagar e para que conta transferir.
  async minePagamento(ctx) {
    const { user } = ctx.state;
    const edicao = await service().edicaoAtual();
    const candidaturas = edicao ? await candidaturasAPagar(user, edicao) : [];
    const porPagar = candidaturas.filter((c) => c.estado === 'pendente');
    const conta = await strapi.entityService.findMany('api::dados-pagamento.dados-pagamento', {
      fields: ['titular', 'banco', 'conta', 'nib', 'iban', 'swift', 'instrucoes'],
    });
    ctx.body = {
      data: {
        edicao: edicao?.N_Edicao ?? null,
        // Vai no descritivo da transferência, para a organização a identificar.
        referencia: edicao ? `PNP${edicao.N_Edicao}-${user.id}` : null,
        candidaturas,
        ...calcularTotal(porPagar.map((c) => c.taxa), candidaturas.length),
        conta: conta ?? null,
      },
    };
  },

  // Uma transferência cobre todas as candidaturas por pagar. Quem marca como
  // "pago" é a organização, no painel, depois de ver o dinheiro na conta.
  async mineComprovativo(ctx) {
    const { user } = ctx.state;
    const fileId = ctx.request.body?.fileId;
    if (!Number.isInteger(fileId)) return ctx.badRequest('fileId inválido.');

    const files = await uploads().findOwnUnattachedFiles([fileId], user.id);
    if (!files) return ctx.forbidden('Só pode associar ficheiros que carregou.');
    if (!/^image\/(png|jpeg)$|^application\/pdf$/.test(files[0].mime)) {
      return ctx.badRequest('O comprovativo tem de ser PDF, PNG ou JPG.');
    }

    const edicao = await service().edicaoAtual();
    const candidaturas = edicao ? await candidaturasAPagar(user, edicao) : [];
    const porPagar = candidaturas.filter((c) => c.estado === 'pendente');
    if (!porPagar.length) return ctx.badRequest('Não tem candidaturas por pagar.');

    const percentagem = descontoPercentagem(candidaturas.length);
    for (const { id, taxa } of porPagar) {
      await strapi.entityService.update(UID, id, {
        data: {
          comprovativo: fileId,
          comprovativo_em: new Date(),
          pagamento_estado: 'em_verificacao',
          pagamento_motivo: null,
          // O que foi pedido ao concorrente por este trabalho (taxa e valor já
          // com desconto), para detetar uma mudança de categoria posterior.
          taxa_paga: taxa,
          valor_comprovativo: taxa === null ? null : comDesconto(taxa, percentagem),
        },
      });
    }
    ctx.body = { data: { atualizadas: porPagar.length } };
  },

  // Link do email (via página do site). POST de propósito: os scanners de
  // links dos clientes de email fazem GET e confirmariam sozinhos.
  async confirmar(ctx) {
    const token = ctx.request.body?.token;
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return ctx.badRequest('Link inválido ou expirado.');

    const [entity] = await strapi.entityService.findMany(UID, {
      filters: { confirmacao_token: service().hashToken(token), confirmada_em: { $null: true } },
      publicationState: 'preview',
      fields: ['id', 'nome_projeto', 'requer_confirmacao'],
      populate: EDICAO_POPULATE,
      limit: 1,
    });
    if (!entity || service().expirada(entity)) {
      return ctx.badRequest('Link inválido ou expirado.');
    }

    await strapi.entityService.update(UID, entity.id, { data: { confirmada_em: new Date(), confirmacao_token: null } });
    ctx.body = { data: { nome_projeto: entity.nome_projeto } };
  },
}));
