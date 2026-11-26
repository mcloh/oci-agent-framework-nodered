# Exemplo de mensagem Node-RED

Configure os nodes de serviço e credenciais no editor. Para uma busca RAG com os valores padrão, um node Inject ou Function pode produzir:

```json
{"client":"cliente-exemplo","project":"projeto-exemplo","payload":"Qual é o assunto do manual?"}
```

Para ingestão, acrescente `source` e opcionalmente `title`; o conteúdo textual vai em `payload`. As propriedades podem ser mapeadas no editor do node ou substituídas por valores fixos.

Para o harness com memória e modo **propriedade de msg**, configure o caminho da sessão, por exemplo `sessionId`, e forneça uma string aleatória com 32 a 128 caracteres. Em um fluxo HTTP, selecione **Header HTTP** e use `X-Session-Id`. O identificador de sessão não substitui autenticação.
