'use strict';

/**
 * inscricao service
 *
 * Além do serviço core: email de confirmação da candidatura (enviado ao
 * submeter) e limpeza das candidaturas não confirmadas dentro do prazo.
 */

const crypto = require('crypto');
const { createCoreService } = require('@strapi/strapi').factories;

const { taxaDaCategoria } = require('../../../utils/taxas');

const UID = 'api::inscricao.inscricao';

const EDICAO_UID = 'api::edicao.edicao';
const TZ = 'Atlantic/Cape_Verde';

// Só o hash fica na base de dados — quem lê a BD não consegue confirmar.
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Descrição da peça: máximo de palavras definido no regulamento.
const MAX_PALAVRAS_DESCRICAO = 200;
const countWords = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean).length;

const formatDate = (value) =>
  new Date(value).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: TZ });

// Dia (hora de Cabo Verde, UTC-1 sem horário de verão) de uma data da edição.
const diaCV = (value) => new Date(value).toLocaleDateString('en-CA', { timeZone: TZ }).split('-').map(Number);

// Prazo = fim do dia de inscricoes_fim, para "até dia X" incluir o dia X inteiro.
const endOfDay = (dataFim) => {
  if (!dataFim) return null;
  const [y, m, d] = diaCV(dataFim);
  return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) + 60 * 60 * 1000);
};

// Abertura = início do dia de inscricoes_inicio, para "a partir de dia X".
const startOfDay = (dataInicio) => {
  if (!dataInicio) return null;
  const [y, m, d] = diaCV(dataInicio);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) + 60 * 60 * 1000);
};

module.exports = createCoreService(UID, ({ strapi }) => ({
  hashToken,

  // Campos obrigatórios para submeter — os mesmos que o formulário marca
  // como passo concluído.
  missingFields(entity) {
    const missing = [];
    if (!entity.nome_completo) missing.push('Concorrente');
    if (!entity.responsavel) missing.push('Responsável pela inscrição');
    if (!entity.categoria) missing.push('Categoria');
    if (!entity.nome_projeto) missing.push('Título da peça');
    if (!entity.con_criativo) missing.push('Breve descrição');
    else if (countWords(entity.con_criativo) > MAX_PALAVRAS_DESCRICAO) missing.push(`Breve descrição (máx. ${MAX_PALAVRAS_DESCRICAO} palavras)`);
    if (!(entity.meios_divulgacao ?? []).length) missing.push('Meios de divulgação');
    if (!(entity.equipa ?? []).length) missing.push('Equipa técnica');
    if (!(entity.fileLink ?? []).length) missing.push('Documentos');
    return missing;
  },

  // Edição em que as novas candidaturas entram: a mais recente publicada.
  async edicaoAtual() {
    const [edicao] = await strapi.entityService.findMany(EDICAO_UID, {
      fields: ['id', 'N_Edicao', 'inscricoes_inicio', 'inscricoes_fim', 'votacao_inicio', 'votacao_fim', 'finalistas_publicados_em', 'resultados_publicados_em'],
      sort: { N_Edicao: 'desc' },
      publicationState: 'live',
      limit: 1,
    });
    return edicao ?? null;
  },

  // Prazo para submeter e confirmar. Só as candidaturas criadas com este
  // fluxo (requer_confirmacao) têm prazo; é lido sempre da edição, para
  // acompanhar alterações a inscricoes_fim feitas no painel.
  prazo(entity) {
    if (!entity?.requer_confirmacao) return null;
    return endOfDay(entity.edicoes?.inscricoes_fim);
  },

  // Ainda não abriram as candidaturas da edição (antes de inscricoes_inicio).
  porAbrir(edicao) {
    const abertura = startOfDay(edicao?.inscricoes_inicio);
    return !!abertura && abertura > new Date();
  },

  abertura(edicao) {
    return startOfDay(edicao?.inscricoes_inicio);
  },

  // Votação pública: de votacao_inicio a votacao_fim (dias inteiros). Sem
  // data de início não abre; sem data de fim fica aberta até à edição seguinte.
  votacaoEstado(edicao) {
    const inicio = startOfDay(edicao?.votacao_inicio);
    const fim = endOfDay(edicao?.votacao_fim);
    const agora = new Date();
    if (!inicio || inicio > agora) return 'por_abrir';
    if (fim && fim < agora) return 'encerrada';
    return 'aberta';
  },

  votacaoAbertura(edicao) {
    return startOfDay(edicao?.votacao_inicio);
  },

  expirada(entity) {
    const prazo = this.prazo(entity);
    return !!prazo && prazo < new Date();
  },

  // Gera um token novo (o anterior deixa de valer) e devolve-o em claro
  // para ir no link do email.
  newConfirmationToken() {
    const token = crypto.randomBytes(32).toString('hex');
    return { token, hash: hashToken(token) };
  },

  async sendConfirmationEmail(entity, email, token) {
    const clientUrl = (process.env.CLIENT_URL || '').replace(/\/$/, '');
    const link = `${clientUrl}/inscricao/confirmar?token=${token}`;
    const prazoDate = this.prazo(entity);
    const prazo = prazoDate ? formatDate(prazoDate) : null;

    const html = `<p>Olá${entity.nome_completo ? ` ${escapeHtml(entity.nome_completo)}` : ''},</p>
<p>Recebemos a submissão da sua candidatura ao Prémio Nacional de Publicidade:</p>
<ul>
  <li><strong>Projeto:</strong> ${escapeHtml(entity.nome_projeto)}</li>
  <li><strong>Categoria:</strong> ${escapeHtml(entity.categoria)}</li>
</ul>
<p>Para concluir, confirme a candidatura e a seguinte declaração de responsabilidade:</p>
<blockquote>Declaro que o trabalho submetido respeita as normas legais e éticas vigentes em Cabo Verde e aceito integralmente o <a href="${clientUrl}/regulamentos">regulamento</a> do Prémio Nacional de Publicidade PALMEIRA.</blockquote>
<p><a href="${link}">Confirmar candidatura</a></p>
${prazo ? `<p>A candidatura tem de ser confirmada até <strong>${prazo}</strong>; ${entity.correcao_pedida_em ? 'depois disso já não poderá ser corrigida' : 'caso contrário será eliminada'}.</p>` : ''}
${taxaDaCategoria(entity.categoria) === 0 ? '' : `<p>A inscrição só é válida depois de a organização confirmar o pagamento da taxa. Depois de confirmar a candidatura, veja os dados bancários e envie o comprovativo na <a href="${clientUrl}/inscricao/pagamento">página de pagamento</a>.</p>`}
<p>Se não submeteu esta candidatura, ignore este email.</p>
<p>Prémio Nacional de Publicidade</p>`;

    await strapi.plugin('email').service('email').send({
      to: email,
      from: process.env.SMTP_FROM ? `Prémio Nacional de Publicidade <${process.env.SMTP_FROM}>` : undefined,
      replyTo: process.env.SMTP_REPLYTO || undefined,
      subject: 'Confirme a sua candidatura — Prémio Nacional de Publicidade',
      html,
    });
  },

  // Aviso da organização ao concorrente (correção, comprovativo recusado…).
  async sendAviso(email, { assunto, texto, link }) {
    const clientUrl = (process.env.CLIENT_URL || '').replace(/\/$/, '');
    const paragrafos = texto.map((t) => `<p>${escapeHtml(t).replace(/\n/g, '<br>')}</p>`).join('\n');
    await strapi.plugin('email').service('email').send({
      to: email,
      from: process.env.SMTP_FROM ? `Prémio Nacional de Publicidade <${process.env.SMTP_FROM}>` : undefined,
      replyTo: process.env.SMTP_REPLYTO || undefined,
      subject: `${assunto} — Prémio Nacional de Publicidade`,
      html: `<p>Olá,</p>\n${paragrafos}\n<p><a href="${clientUrl}${link[0]}">${escapeHtml(link[1])}</a></p>\n<p>Prémio Nacional de Publicidade</p>`,
    });
  },

  // Apaga as candidaturas não confirmadas depois do fim do período de
  // candidaturas da edição, com os ficheiros que carregaram. As antigas
  // (sem requer_confirmacao) nunca são tocadas, nem as que a organização
  // mandou corrigir: essas já podem estar pagas, é a organização que decide.
  async cleanupExpired() {
    const pending = await strapi.entityService.findMany(UID, {
      filters: { requer_confirmacao: true, confirmada_em: { $null: true }, correcao_pedida_em: { $null: true } },
      publicationState: 'preview',
      fields: ['id', 'requer_confirmacao'],
      populate: {
        edicoes: { fields: ['inscricoes_inicio', 'inscricoes_fim'] },
        fileLink: { populate: { ficheiro: { fields: ['id'] } } },
      },
    });
    const expired = pending.filter((i) => this.expirada(i));

    for (const inscricao of expired) {
      const fileIds = (inscricao.fileLink ?? []).map((f) => f.ficheiro?.id).filter(Boolean);
      await strapi.entityService.delete(UID, inscricao.id);
      for (const fileId of fileIds) {
        const file = await strapi.entityService.findOne('plugin::upload.file', fileId);
        if (file) await strapi.plugin('upload').service('upload').remove(file);
      }
    }
    if (expired.length) strapi.log.info(`Eliminadas ${expired.length} candidatura(s) não confirmada(s) dentro do prazo.`);
  },
}));
