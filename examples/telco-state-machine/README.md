# Máquina de estados do atendimento Telco

O arquivo `machine.json` configura o Agent supervisor do subfluxo Telco da demonstração; os nomes de delegação correspondem aos IDs dos especialistas no fluxo de exemplo. Os arquivos `supervisor-addendum.md` e `specialist-addendum.md` complementam os prompts existentes.

O fluxo distingue autorização de uso da linha, confirmação do resumo de recarga e verificação de pagamento. Entradas literais configuradas são interpretadas diretamente; outras respostas à pergunta de confirmação passam por classificação semântica da mensagem do usuário, restrita aos eventos previstos para o estado. Uma resposta ambígua não confirma nem executa ferramentas. Um evento confiável do fluxo também pode fornecer a confirmação; o agente não dispara diretamente os eventos reservados ao fluxo. A confirmação do cliente não comprova titularidade nem pagamento: a verificação do pagamento depende de `msg.agentStateEvent = {event: "pagamento_verificado"}` fornecido por uma integração confiável, após validação externa.

Após identificar TIM Pré, o supervisor registra a linha e a intenção e solicita autorização. O especialista cria a sessão da linha; o retorno bem-sucedido da ferramenta registra a sessão no estado automaticamente; a consulta de saldo fica vinculada a essa linha e sessão. O pedido de recarga só registra valor, meio e chave de idempotência após consultar as opções retornadas pelo MCP e verificar que a combinação está disponível; a ferramenta deve usar os mesmos dados. Quando o retorno da criação for bem-sucedido, o runtime registra a transação e avança para pagamento pendente automaticamente; o modelo não aciona essa transição. A resposta de criação usa um template com código ou checkout, validade em UTC e protocolo retornados, sem reformatar a data pelo modelo. Mudanças exigem novo resumo e confirmação. A troca explícita de linha limpa o estado e exige nova autorização. Os dados do MCP da demonstração são sintéticos.

O estado restringe quais ferramentas podem executar e compara argumentos com o estado, mas não autentica o usuário, não valida a titularidade da linha e não substitui o PSP, regras de pagamento, idempotência do serviço de destino ou verificação independente. O estado é atualizado por ferramenta e chamadas de modelo; erros ou respostas ambíguas devem ser tratados sem presumir sucesso. Nunca use este exemplo para processar pagamentos reais sem controles próprios e validação ponta a ponta.

Para usar em outro fluxo, substitua os IDs `local_...` pelos IDs dos especialistas do fluxo, configure memória persistente e cole `machine.json` no campo **Estados (JSON)** do Agent supervisor. Ajuste os prompts conforme os complementos. O estado só é compartilhado com especialistas locais, não com agentes A2A remotos.

## Montagem no Node-RED

A aba **Telco Agent** expõe o mesmo subfluxo por A2A e por HTTP. As entradas e saídas usam os nodes de protocolo correspondentes, com debug para acompanhar as mensagens.

![Fluxo Telco no Node-RED com entradas A2A e HTTP ligadas ao subfluxo do agente](nodered-example-1.png)

No subfluxo, o **Agente Telco** coordena os especialistas, o RAG e os servidores MCP selecionados. As linhas coloridas representam essas referências de configuração; a saída do agente segue para o fluxo e para a gravação de logs no Oracle.

![Subfluxo do Agente Telco com especialistas, RAG, servidores MCP e gravação de logs](nodered-example-2.png)
