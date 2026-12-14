// The ways a company pays commission, each with its "?" (what it is and an example with numbers). Shared by
// Configurações → Pagamento and the first configuration of a company (components/setup-wizard/).
import type { OptionHelp } from '@/components/settings/option-help';
import type { CommissionMode } from '@/lib/organization-settings';

export const COMMISSION_OPTIONS: Array<{ value: CommissionMode; title: string; text: string; help: OptionHelp; wide?: boolean }> = [
  {
    value: 'excess',
    title: 'Sobre o excedente',
    text: 'Paga o que passa do fixo',
    help: {
      what: 'O percentual é aplicado sobre o total das OS do técnico. A comissão é só o que sobra depois de descontar o fixo dele: o salário base mais os vales que abatem. Abaixo do fixo não há comissão, e o técnico recebe o salário base.',
      examples: [
        {
          title: 'Produção acima do fixo',
          rows: [
            ['Total das OS', 'R$ 10.000'],
            ['30% das OS', 'R$ 3.000'],
            ['Salário base', '− R$ 2.000'],
            ['VR (abate)', '− R$ 500'],
          ],
          result: ['Comissão', 'R$ 500'],
        },
        {
          title: 'Produção abaixo do fixo',
          rows: [
            ['Total das OS', 'R$ 5.000'],
            ['30% das OS', 'R$ 1.500'],
            ['Fixo (salário + VR)', 'R$ 2.500'],
          ],
          result: ['Comissão', 'R$ 0 (recebe o salário)'],
        },
      ],
      note: 'Cada vale abate ou não da comissão: isso se escolhe nos painéis de VR e VA, logo abaixo.',
    },
  },
  {
    value: 'percentage',
    title: 'Percentual da produção',
    text: '% do valor das OS',
    help: {
      what: 'A comissão é o percentual aplicado sobre o total das OS do técnico no mês, somada ao salário base. Nada é abatido: salário e vales não entram na conta da comissão.',
      examples: [
        {
          rows: [
            ['Total das OS', 'R$ 10.000'],
            ['Comissão (30%)', 'R$ 3.000'],
            ['Salário base', 'R$ 2.000'],
          ],
          result: ['Salário + comissão', 'R$ 5.000'],
        },
      ],
      note: 'Cada técnico pode ter o seu percentual no cadastro. Sem percentual próprio, vale o padrão daqui.',
    },
  },
  {
    value: 'per_service',
    title: 'Valor fixo por OS',
    text: 'R$ por serviço feito',
    help: {
      what: 'Cada OS do mês vale um valor fixo, não importa o preço do serviço. A comissão é esse valor vezes a quantidade de OS, somada ao salário base.',
      examples: [
        {
          rows: [
            ['OS no mês', '42'],
            ['Valor por OS', 'R$ 30'],
          ],
          result: ['Comissão', 'R$ 1.260'],
        },
      ],
      note: 'Cada técnico pode ter o seu valor no cadastro. Sem valor próprio, vale o padrão daqui.',
    },
  },
  {
    value: 'per_hour',
    title: 'Valor por hora',
    text: 'R$ por hora trabalhada',
    help: {
      what: 'A comissão é o valor da hora vezes as horas trabalhadas no mês, que vêm do apontamento da escala e do Porto. É somada ao salário base.',
      examples: [
        {
          rows: [
            ['Horas no mês', '200 h'],
            ['Valor da hora', 'R$ 12'],
          ],
          result: ['Comissão', 'R$ 2.400'],
        },
      ],
      note: 'Cada técnico pode ter o seu valor no cadastro. Sem valor próprio, vale o padrão daqui.',
    },
  },
  {
    value: 'per_day',
    title: 'Diária',
    text: 'R$ por dia trabalhado',
    help: {
      what: 'A comissão é o valor do dia vezes os dias em que o técnico teve horas apontadas no mês. É somada ao salário base.',
      examples: [
        {
          rows: [
            ['Dias trabalhados', '22'],
            ['Valor do dia', 'R$ 100'],
          ],
          result: ['Comissão', 'R$ 2.200'],
        },
      ],
      note: 'Um dia só conta se tiver horas apontadas. Cada técnico pode ter o seu valor no cadastro.',
    },
  },
  {
    value: 'none',
    title: 'Sem comissão',
    text: 'Só salário e extras',
    help: {
      what: 'Nenhuma comissão é calculada. O técnico recebe o salário base, as horas extras e o prêmio por produção, se a empresa tiver faixas de prêmio.',
      examples: [
        {
          rows: [
            ['Salário base', 'R$ 2.000'],
            ['Horas extras', 'R$ 150'],
            ['Prêmio por produção', 'R$ 100'],
          ],
          result: ['Em conta', 'R$ 2.250'],
        },
      ],
      note: 'Os campos de percentual, mínimo garantido e teto não aparecem neste modo.',
    },
  },
  {
    value: 'custom',
    title: 'Personalizado',
    text: 'Monte o seu cálculo, etapa por etapa',
    wide: true,
    help: {
      what: 'Para a empresa que paga de um jeito só seu. Você monta o cálculo em etapas, respondendo a perguntas: uma porcentagem de algo, um valor por unidade, tirar o salário e os vales, pagar por faixas, pagar só depois de uma meta, garantir um mínimo. Cada etapa pode usar o resultado das anteriores, e a última é a comissão do mês.',
      examples: [
        {
          title: 'Exemplo: faixas de OS (42 OS no mês)',
          rows: [
            ['As primeiras 40 OS: R$ 20 cada', 'R$ 800'],
            ['Da 41ª em diante: R$ 30 cada (2 OS)', 'R$ 60'],
          ],
          result: ['Comissão', 'R$ 860'],
        },
        {
          title: 'Exemplo: só depois da meta',
          rows: [
            ['1. 20% da produção (R$ 10.000)', 'R$ 2.000'],
            ['2. Se a produção passar de R$ 8.000, vale a etapa 1', 'R$ 2.000'],
          ],
          result: ['Comissão (com R$ 7.000 de produção: R$ 0)', 'R$ 2.000'],
        },
      ],
      note: 'Na janela, um exemplo de um mês mostra o que cada etapa dá enquanto você monta. O mínimo garantido e o teto abaixo continuam valendo. Salário e vales só entram na conta se você os usar numa etapa.',
    },
  },
];
