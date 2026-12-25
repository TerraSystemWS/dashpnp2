'use strict';

/**
 * Critérios e pesos do júri — Anexo Técnico do regulamento da VIII edição.
 * Cada critério é avaliado de 1 a 5; os pesos somam 100.
 *
 * O terceiro valor marca o critério de desempate. O regulamento diz
 * "Criatividade e Originalidade"; nas categorias em que não existe com esse
 * nome usa-se o critério criativo equivalente. Sem nenhum, um empate vai
 * diretamente para o Presidente do Júri.
 */

const D = true;

const CRITERIOS = {
  'televisao': [['Criatividade e Originalidade', 30, D], ['Impacto Emocional', 20], ['Qualidade Técnica (fotografia, som, edição)', 30], ['Pertinência Estratégica', 20]],
  'radio': [['Criatividade e Originalidade', 30, D], ['Clareza da Mensagem', 25], ['Sonoplastia e Jingle', 25], ['Adequação ao Meio Rádio', 20]],
  'design grafico': [['Inovação Visual', 25, D], ['Layout e Tipografia', 20], ['Fotografia/Ilustração', 20], ['Impacto Persuasivo', 20], ['Adequação Cultural', 15]],
  'internet e redes sociais': [['Criatividade Digital', 30, D], ['Interatividade (alcance, engajamento, partilhas)', 25], ['Design e Copy/Redação', 25], ['Inovação Tecnológica', 20]],
  'mobile first': [['Adaptação ao Formato Móvel', 30], ['Usabilidade e Experiência do Utilizador', 25], ['Métricas de Alcance', 20], ['Inovação Digital', 25, D]],
  'campanha integrada': [['Conceito Transversal', 30, D], ['Integração Multicanal (mínimo 4 meios distintos)', 25], ['Qualidade Técnica', 25], ['Impacto Abrangente', 20]],
  'responsabilidade social e sustentabilidade': [['Relevância da Causa', 30], ['Impacto Social/Ambiental', 30], ['Inclusividade', 20], ['Adequação Cultural', 20]],
  'criatividade local': [['Autenticidade Cultural', 30], ['Inovação Criativa', 25, D], ['Impacto Identitário', 25], ['Qualidade Técnica', 20]],
  'branding': [['Clareza Estratégica', 30], ['Representação Gráfica', 25], ['Inovação na Gestão da Marca', 25, D], ['Pertinência ao Mercado', 20]],
  'branding activation': [['Conceito Inovador', 30, D], ['Interação com o Público', 25], ['Direção de Arte e Ambiente', 25], ['Impacto da Ativação', 20]],
  'branded content': [['Narrativa Relevante', 30], ['Ligação ao Consumidor', 25], ['Engajamento', 25], ['Função Social', 20]],
  'talento universitario': [['Pertinência do Tema', 25], ['Criatividade e Originalidade', 30, D], ['Qualidade Técnica', 25], ['Visão Crítica/Inovadora', 20]],
  'talento jovem': [['Potencial Criativo', 30, D], ['Execução Técnica Básica', 25], ['Adequação Cultural', 20], ['Impacto Comunicativo', 25]],
  'fotografia publicitaria e comercial': [['Criatividade e Originalidade', 30, D], ['Impacto Visual', 25], ['Qualidade Técnica (composição, iluminação, edição)', 25], ['Pertinência Estratégica', 20]],
  'comunicacao institucional e relacoes publicas': [['Clareza da Mensagem', 30], ['Pertinência Institucional', 25], ['Impacto Social e Reputacional', 25], ['Criatividade e Inovação', 20, D]],
};

const GRANDE_PREMIO = [['Excelência Global (criatividade, impacto, qualidade técnica, pertinência cultural e inovação)', 100]];

const GRALHAS = { 'desgin grafico': 'design grafico' };

// A categoria é guardada como texto na candidatura: compara-se sem acentos,
// maiúsculas, "(nova)" nem o prefixo "Categoria".
const chaveCategoria = (s) => {
  const chave = String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(nova\)/g, '')
    .replace(/^\s*categoria\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return GRALHAS[chave] ?? chave;
};

const paraObjetos = (lista) => lista.map(([nome, peso, desempate]) => ({ nome, peso, desempate: !!desempate }));

// null = categoria sem critérios no regulamento.
const criteriosDe = (categoria) => {
  const lista = CRITERIOS[chaveCategoria(categoria)];
  return lista ? paraObjetos(lista) : null;
};

const criteriosGrandePremio = () => paraObjetos(GRANDE_PREMIO);

module.exports = { chaveCategoria, criteriosDe, criteriosGrandePremio };
