'use strict';

/**
 * Apuramento dos resultados do júri (regulamento, ponto VII):
 * nota de cada jurado = média dos critérios com os pesos da categoria;
 * nota do trabalho = média dos jurados; só é premiável com 4 ou mais; o
 * empate resolve-se pelo critério criativo e, se persistir, pelo Presidente.
 *
 * Trabalha-se em pontos (peso × nota, de 100 a 500) para não haver
 * arredondamentos: 400 pontos = média 4.
 */

const { chaveCategoria, criteriosDe, criteriosGrandePremio } = require('../../../utils/criterios');

const UID = 'api::avaliacao.avaliacao';
const INSCRICAO_UID = 'api::inscricao.inscricao';
const CONFLITO_UID = 'api::conflito-interesse.conflito-interesse';
const DISTINCAO_UID = 'api::distincao.distincao';
const VOTO_UID = 'api::votacao-publica.votacao-publica';

const MINIMO_PONTOS = 400;
// Edições anteriores à VIII: uma só nota por trabalho.
const NOTAS_ANTIGAS = { insuficiente: 100, Insuficiente: 200, Suficiente: 300, Bom: 400, Excelente: 500 };

const media = (valores) => (valores.length ? valores.reduce((s, v) => s + v, 0) / valores.length : null);
const notaDesempate = (a) => (a.criterios ?? []).find((c) => c.desempate)?.nota ?? null;

const comparar = (a, b) => (b.pontos ?? -1) - (a.pontos ?? -1) || (b.desempate ?? 0) - (a.desempate ?? 0);

// Ordena e dá a mesma posição a quem fica empatado depois do desempate.
const ordenar = (lista) => {
  const ordenada = [...lista].sort(comparar);
  return ordenada.map((t) => ({
    ...t,
    posicao: t.pontos === null ? null : ordenada.findIndex((x) => comparar(x, t) === 0) + 1,
    empate: t.pontos !== null && ordenada.filter((x) => comparar(x, t) === 0).length > 1,
  }));
};

const resumir = (avaliacoes) => {
  const pontos = media(avaliacoes.map((a) => a.pontos ?? NOTAS_ANTIGAS[a.notas]).filter((p) => p != null));
  return {
    pontos,
    media: pontos === null ? null : pontos / 100,
    desempate: media(avaliacoes.map(notaDesempate).filter((n) => n !== null)),
    premiavel: pontos !== null && pontos >= MINIMO_PONTOS,
  };
};

const nomeDe = (user) => user?.nome || user?.username || 'Jurado';

module.exports = () => ({
  minimo: MINIMO_PONTOS,

  criterios(tipo, categoria) {
    return tipo === 'grande_premio' ? criteriosGrandePremio() : criteriosDe(categoria);
  },

  conflitos(edicaoId, juradoId) {
    return strapi.entityService.findMany(CONFLITO_UID, {
      filters: { edicao: { id: edicaoId }, ...(juradoId ? { jurado: { id: juradoId } } : {}) },
      populate: { jurado: { fields: ['id', 'username', 'nome'] } },
      sort: { createdAt: 'asc' },
    });
  },

  distincoes(edicaoId) {
    return strapi.entityService.findMany(DISTINCAO_UID, {
      filters: { edicao: { id: edicaoId } },
      populate: { inscricao: { fields: ['id', 'nome_projeto', 'nome_completo', 'categoria', 'publishedAt'] } },
      sort: { id: 'asc' },
    });
  },

  async apurar(edicaoId) {
    const [trabalhos, avaliacoes, conflitos, distincoes, votos, jurados] = await Promise.all([
      strapi.entityService.findMany(INSCRICAO_UID, {
        filters: { edicoes: { id: edicaoId } },
        fields: ['id', 'nome_projeto', 'nome_completo', 'categoria'],
        publicationState: 'live',
        sort: { id: 'asc' },
      }),
      strapi.entityService.findMany(UID, {
        filters: { inscricoe: { edicoes: { id: edicaoId } } },
        populate: { user_id: { fields: ['id', 'username', 'nome'] }, inscricoe: { fields: ['id'] } },
      }),
      this.conflitos(edicaoId),
      this.distincoes(edicaoId),
      strapi.entityService.findMany(VOTO_UID, {
        filters: { inscricoe: { edicoes: { id: edicaoId } } },
        fields: ['id'],
        populate: { inscricoe: { fields: ['id'] } },
      }),
      strapi.db.query('plugin::users-permissions.user').findMany({
        where: { role: { type: 'jurado' }, blocked: { $ne: true } },
        select: ['id', 'username', 'nome'],
      }),
    ]);

    const impedido = (juradoId, categoria) =>
      conflitos.some((c) => c.jurado?.id === juradoId && chaveCategoria(c.categoria) === chaveCategoria(categoria));

    // Não contam as notas de quem declarou conflito depois de avaliar, nem as
    // dadas noutra categoria antes de uma correção.
    const validas = (trabalho, tipo) =>
      avaliacoes.filter(
        (a) =>
          a.inscricoe?.id === trabalho.id &&
          (a.tipo ?? 'categoria') === tipo &&
          !impedido(a.user_id?.id, trabalho.categoria) &&
          (!a.categoria || chaveCategoria(a.categoria) === chaveCategoria(trabalho.categoria))
      );

    const linha = (trabalho, tipo) => {
      const suas = validas(trabalho, tipo);
      return {
        id: trabalho.id,
        nome_projeto: trabalho.nome_projeto,
        nome_completo: trabalho.nome_completo,
        categoria: trabalho.categoria,
        ...resumir(suas),
        avaliacoes: suas.map((a) => ({
          id: a.id,
          jurado: nomeDe(a.user_id),
          media: (a.pontos ?? NOTAS_ANTIGAS[a.notas]) / 100,
          criterios: a.criterios ?? null,
          comentario: a.criterios ? a.comentario : null,
        })),
        em_falta: jurados
          .filter((j) => !impedido(j.id, trabalho.categoria) && !suas.some((a) => a.user_id?.id === j.id))
          .map(nomeDe),
      };
    };

    const grupos = new Map();
    for (const t of trabalhos) {
      const chave = chaveCategoria(t.categoria);
      if (!grupos.has(chave)) grupos.set(chave, { categoria: t.categoria, trabalhos: [] });
      grupos.get(chave).trabalhos.push(linha(t, 'categoria'));
    }

    const vencedores = new Set(distincoes.filter((d) => d.tipo === 'vencedor').map((d) => d.inscricao?.id));
    const contagem = new Map();
    for (const v of votos) if (v.inscricoe) contagem.set(v.inscricoe.id, (contagem.get(v.inscricoe.id) ?? 0) + 1);

    return {
      categorias: [...grupos.values()].map((g) => ({ ...g, trabalhos: ordenar(g.trabalhos) })),
      grande_premio: ordenar(trabalhos.filter((t) => vencedores.has(t.id)).map((t) => linha(t, 'grande_premio'))),
      votos: trabalhos
        .filter((t) => contagem.has(t.id))
        .map((t) => ({ id: t.id, nome_projeto: t.nome_projeto, categoria: t.categoria, votos: contagem.get(t.id) }))
        .sort((a, b) => b.votos - a.votos),
      conflitos: conflitos.map((c) => ({ id: c.id, jurado: nomeDe(c.jurado), categoria: c.categoria, motivo: c.motivo })),
      distincoes: distincoes
        .filter((d) => d.inscricao)
        .map((d) => ({ id: d.id, tipo: d.tipo, inscricao: d.inscricao.id, nome_projeto: d.inscricao.nome_projeto, categoria: d.inscricao.categoria })),
      jurados: jurados.length,
    };
  },
});
