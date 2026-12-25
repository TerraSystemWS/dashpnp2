'use strict';

/**
 * dados-pagamento — lido pelos concorrentes só através de
 * /inscricoes/mine/pagamento (exige conta), nunca diretamente.
 */

const { createCoreController } = require('@strapi/strapi').factories;

module.exports = createCoreController('api::dados-pagamento.dados-pagamento');
