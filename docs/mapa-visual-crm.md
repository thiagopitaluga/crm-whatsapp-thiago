# Mapa visual do Organizap

Revisão de 1 de dezembro de 2026. O inventário cobre as 30 rotas da área autenticada, incluindo dois redirecionamentos. As telas de consulta, criação e edição que usam a biblioteca do CRM recebem os ajustes de seus componentes.

| Área e rotas | O que dificultava o uso | Ajuste aplicado |
| --- | --- | --- |
| Navegação de todos os módulos | Ícones sem nome com o menu recolhido, muitos links com o mesmo peso e títulos que voltavam a “Painel” em algumas rotas | Separação entre grupos, marcador de seleção, identificação dos ícones e títulos por módulo |
| Painel · `/dashboard` | Título duplicado, prioridades repetidas, erro na contagem do Instagram e atalhos depois da tabela | Visão geral com data, indicadores primeiro, seção Meu dia única e atalhos antes da tabela. Contagem de não lidas por usuário e empresa. Legenda fora da rolagem horizontal da tabela |
| Funil · `/pipelines` | Pesquisa e controles de visualização soltos, cartões próximos da cor da coluna e movimento ao passar o mouse | Barra agrupada, cartões em superfície própria e cabeçalho distinto na lista |
| Contatos · `/contacts` | Filtro ocupava uma linha no celular e tabela se misturava ao fundo | Filtro ao lado da busca, ícone com nome acessível e superfície própria para a tabela |
| Caixa de entrada · `/inbox` | A conversa selecionada mudava de posição e a altura do chat podia ultrapassar a área útil no celular | Seleção na margem sem deslocar o texto, quatro áreas iguais no seletor de canais, foco no campo de mensagem e altura adaptada à janela |
| Grupos e Instagram · `/groups`, `/instagram` | As abas consumiam muito espaço vertical e tinham estilos distintos | Abas agrupadas que quebram de linha, seleção com cor e contorno e maior área útil de conversa |
| Tarefas e agenda · `/tasks` | Títulos, métricas e calendário tinham densidades diferentes | Células com largura limitada, calendário mais compacto no celular e números com largura uniforme |
| Anúncios · `/meta-ads`, `/google-ads` | Seletor de plataforma mudava de lugar, as margens se somavam e havia texto decorativo acima do título | Navegação compartilhada no topo, margem única e destaque para os valores |
| Disparos · `/broadcasts`, `/broadcasts/new`, `/broadcasts/[id]`, `/broadcasts/evolution/[id]`, `/broadcasts/evolution/[id]/edit` | Pouca distinção entre nome da campanha e metadados, controles compactos nos formulários | Hierarquia do cartão e padrões compartilhados de botões, campos, seletores e confirmações |
| Automações e fluxos · `/automations`, `/automations/new`, `/automations/[id]/edit`, `/automations/[id]/logs`, `/flows`, `/flows/[id]`, `/flows/[id]/runs` | Títulos e ações disputavam largura e margens consumiam espaço no editor móvel | Cabeçalho que quebra de linha, mais largura no editor, identificação do módulo e controles compartilhados |
| Agentes · `/agents` | Abas com muito espaço entre si e estilo de seleção ligado ao atributo incorreto | Estado ativo corrigido, abas com quebra de linha e seletor de agente adaptável |
| Integrações, avisos e configuração · `/connections`, `/notifications`, `/settings` | Integrações pareciam ações independentes e os títulos variavam entre painéis | Seletor agrupado para integrações e hierarquia comum nos títulos, botões e campos |
| Assinatura e administração · `/assinatura`, `/thiago`, `/thiago/assinaturas` | Cabeçalho genérico e indicadores pouco distintos | Nome correto no cabeçalho, destaque nos valores e títulos alinhados aos demais painéis |
| Rotas antigas · `/movimentacoes`, `/pipelines/movements` | São redirecionamentos | Usam a apresentação da tela de destino |

## Componentes compartilhados

- Os temas claro e escuro usam o mesmo seletor de preferência para superfícies, campos nativos e variações de cor dos componentes. O destaque acompanha a cor escolhida na conta.
- Botões de ação, campos e seletores padrão têm 40 px de altura. Controles compactos atendem barras de ferramentas e tabelas densas. O foco de teclado ganha contorno visível.
- Menus de seleção abrem abaixo do campo quando há espaço. Abas podem ocupar mais de uma linha. Diálogos longos permitem rolagem dentro da janela.
- As páginas de apresentação, planos, autenticação e convite têm composição de marca própria. Os controles importados da biblioteca recebem as melhorias.
