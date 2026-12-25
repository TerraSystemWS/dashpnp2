'use strict';

/**
 * dados-pagamento — lido pelos concorrentes só através de
 * /inscricoes/mine/pagamento (exige conta), nunca diretamente.
 */

const { createCoreRouter } = require('@strapi/strapi').factories;

module.exports = createCoreRouter('api::dados-pagamento.dados-pagamento');
