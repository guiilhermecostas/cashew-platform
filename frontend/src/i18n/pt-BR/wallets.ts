import type { Catalogue } from '../runtime';

/** pt-BR: payout wallets (list, form, address hints). Keys are the English texts of the code. */
const catalogue: Catalogue = {
  'wallet\u0004Added {date}': 'Adicionada em {date}',
  'Withdrawals are paid in USDT on the network you choose.': 'Os saques são pagos em USDT na rede que você escolher.',
  'Wallet address': 'Endereço da carteira',
  'Looks like a valid {network} address.': 'Parece um endereço {network} válido.',
  'Wallet name': 'Nome da carteira',
  'Only for you, to recognise it. For example “Main wallet”.': 'Só para você, para reconhecê-la. Por exemplo, “Carteira principal”.',
  'Check the network before you save': 'Confira a rede antes de salvar',
  'Send and receive USDT on the same network. A wallet on another network cannot be recovered: funds sent to the wrong network are lost.':
    'Envie e receba USDT na mesma rede. Uma carteira em outra rede não pode ser recuperada: fundos enviados para a rede errada são perdidos.',
  'wallet status\u0004In review': 'Em análise',
  'wallet status\u0004Approved': 'Aprovada',
  'wallet status\u0004Rejected': 'Rejeitada',
  'Saved wallets': 'Carteiras salvas',
  'Not approved: {reason}': 'Não aprovada: {reason}',
  'Remove wallet {name}': 'Remover carteira {name}',
  'T… (34 characters)': 'T… (34 caracteres)',
  'Starts with T and has 34 characters.': 'Começa com T e tem 34 caracteres.',
  '0x… (42 characters)': '0x… (42 caracteres)',
  'Starts with 0x and has 42 characters.': 'Começa com 0x e tem 42 caracteres.',
  'Base58 address (32–44 characters)': 'Endereço Base58 (32 a 44 caracteres)',
  'A Base58 address of 32 to 44 characters.': 'Um endereço Base58 de 32 a 44 caracteres.',
  'This is not a valid {network} address. {hint} Check it for typos.':
    'Este não é um endereço {network} válido. {hint} Confira se há erros de digitação.',
  '{name}’s wallet': 'Carteira de {name}',
  'Main wallet': 'Carteira principal',
};
export default catalogue;
