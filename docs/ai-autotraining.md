# Autotraining dos agentes

Em **Agentes de IA → Autotraining**, o administrador escolhe o WhatsApp de origem e um limite entre 1 e 1.000 conversas. A análise usa o histórico de texto já sincronizado no CRM, com mensagens do cliente e do atendente, começando pelas conversas mais recentes.

O processamento é persistente: cada execução do agendador processa um lote de até 20 conversas. Cada conversa contribui com até 24 mensagens recentes e 2.500 caracteres. As mensagens são lidas dentro da conta e do canal escolhidos, até a data de início do treinamento. E-mails, números e links são removidos da amostra antes do envio ao provedor. Não há envio de mensagens pelo WhatsApp.

O worker usa o provedor e a chave da conta e registra o consumo na trilha existente de IA. Treinar manualmente é permitido mesmo com a resposta automática pausada. Não ativa agentes, canais, gatilhos ou ações no CRM.

O resultado fica como proposta editável. O administrador marca os campos que deseja aplicar; apenas textos de persona, objetivo, tom, estilo, comportamento, qualificação, objeções e regras podem ser alterados. Campos sem evidência são omitidos. Se o agente tiver sido salvo após o início da análise, a aplicação retorna conflito e preserva a edição mais recente.

## Operação

- Migração: `20261202080000_ai_autotraining.sql`, aditiva.
- API: `/api/ai/autotraining`, restrita a administradores da conta.
- Agendador: `/api/ai/pipeline-analysis/cron`, protegido pelo segredo existente. Processa o treinamento em paralelo à fila de análises dos cards.
- Leasing: cinco minutos; gravações dependem do token e do estado ativo. Cancelar invalida o token e impede a aplicação do lote em andamento. Uma chamada já enviada ao provedor pode terminar e gerar consumo mesmo após cancelar.
- Três falhas consecutivas encerram a análise sem alterar a configuração. Um treinamento ativo por agente.
- A tabela guarda a configuração de origem e os campos aplicados para auditoria, além dos resumos dos lotes; não duplica as transcrições das conversas.

## Validação

Testes cobrem isolamento por conta, permissões administrativas, limite de conversas, campos permitidos, redação de identificadores, amostras limitadas, progresso, retentativas e conflito de edição. A migração também foi exercitada em transação com rollback, verificando que campos não selecionados permanecem intactos.
