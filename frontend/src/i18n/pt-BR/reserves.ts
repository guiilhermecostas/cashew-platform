import type { Catalogue } from '../runtime';

/** pt-BR: the rolling reserve ("retenção por venda"): what the merchant sees of it. Keys are the English texts of the code. */
const catalogue: Catalogue = {
  Retained: 'Retido',
  'Held back from your sales for a period of up to 90 days. It can be used to cover chargebacks and is released automatically.':
    'Retido das suas vendas por até 90 dias. Pode ser usado para cobrir chargebacks e é liberado automaticamente.',
  'Current balance · {amount} retained': 'Saldo atual · {amount} retido',
};
export default catalogue;
