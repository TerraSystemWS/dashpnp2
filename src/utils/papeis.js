'use strict';

/**
 * Papéis com acesso à área reservada do site:
 * - jurado: avalia e só vê as suas próprias notas;
 * - responsavel: pessoal da EME — gere candidaturas e pagamentos e vê todas
 *   as notas, mas não avalia.
 */

const JURADO = 'jurado';
const RESPONSAVEL = 'responsavel';

// O `role` não vem sempre populado em ctx.state.user — vai buscá-lo se faltar.
const papelDe = async (user) => {
  if (!user) return null;
  let type = user.role?.type;
  if (!type) {
    const full = await strapi.entityService.findOne('plugin::users-permissions.user', user.id, {
      populate: { role: { fields: ['type'] } },
    });
    type = full?.role?.type;
  }
  return type ? type.toLowerCase() : null;
};

module.exports = { JURADO, RESPONSAVEL, papelDe };
