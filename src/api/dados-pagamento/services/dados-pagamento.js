'use strict';

/**
 * dados-pagamento — lido pelos concorrentes só através de
 * /inscricoes/mine/pagamento (exige conta), nunca diretamente.
 */

const { createCoreService } = require('@strapi/strapi').factories;

module.exports = createCoreService('api::dados-pagamento.dados-pagamento');
