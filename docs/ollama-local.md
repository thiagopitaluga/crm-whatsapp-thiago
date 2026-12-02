# Ollama local com o CRM no VPS

Em **Agentes de IA → Agentes → Ollama no seu computador**, um administrador conecta um PC, escolhe o modelo instalado e testa a geração antes de habilitar o motor local.

O conector faz apenas requisições HTTPS de saída para o Organizap. Não é necessário publicar o Ollama na internet, alterar o firewall ou instalar credenciais do Supabase no computador. As requisições locais usam exclusivamente `127.0.0.1:11434`. O serviço não executa comandos, instala modelos ou aceita URLs de ferramentas vindas dos jobs.

## Instalação

O instalador PowerShell exige Ollama e Node.js no Windows. Ele grava o conector em `%LOCALAPPDATA%\Organizap\Ollama\<connection-id>`, protege o token com DPAPI para o usuário atual e cria um atalho na pasta Inicializar. O processo inicia oculto no login do Windows, com mutex por conexão para evitar cópias concorrentes. O Ollama é iniciado se estiver instalado e não estiver respondendo. O CRM e seus dados permanecem no VPS/Supabase.

O instalador contém um token exclusivo e não deve ser compartilhado. No servidor só fica o hash SHA-256. Cada computador pode acessar apenas sua fila de inferência. O botão Desconectar revoga o token; o processo encerra ao receber 401. Para remover a instalação do PC, remova o atalho correspondente da pasta Inicializar e a pasta desta conexão após encerrar seu processo.

## Escopos e disponibilidade

- O Ollama pode ser usado no chat e nas sugestões manuais. A opção avançada de análises/automações é separada e começa desligada; nesse estado, decisões do CRM continuam na nuvem.
- Modelos pequenos devem ser avaliados antes de permitir decisões automáticas. O teste de conexão comprova comunicação e geração, não a qualidade comercial do modelo.
- Os controles existentes de pausa Chat/CRM e as configurações de cada agente são preservados ao trocar o motor.
- A alternativa na nuvem é opcional e usa as credenciais já cadastradas. Somente uma falha local (offline, lotação, timeout, resultado vazio/incompleto ou histórico acima do limite) aciona essa alternativa. Um resultado local completo não é repetido na nuvem.
- Áudios e embeddings mantêm as integrações específicas existentes. O Ollama não assume automaticamente essas funções.
- A inferência local aparece no consumo com provedor `ollama` e custo de API zero; energia e equipamento não entram nessa estimativa. Chamadas de alternativa continuam atribuídas ao provedor e modelo usados.

## Transporte

`ai_local_connections` contém conexão, modelos e presença. `ai_local_jobs` é uma fila temporária: operações somente por service role, leases por job, isolamento por conta/conexão, limite de três jobs e uma inferência simultânea por computador. Uma conexão é considerada offline após 75 segundos sem presença.

Cada pedido vence em até 120 segundos. O perfil local usa contexto de 8.192 tokens e aceita até 18.000 caracteres de entrada; históricos maiores retornam erro explícito ou seguem para a alternativa autorizada. A entrada é apagada ao concluir; resultado e job são removidos quando o solicitante termina. O worker de análise dos cards também elimina transportes expirados, inclusive se um PC nunca reconectar.

Rotas de configuração: `/api/ai/local` (administrador da organização). Transporte: `/api/ai/local/worker` (token exclusivo do conector, sem cookies). A API do PC não recebe chaves da OpenAI, Anthropic ou Supabase.
