# Sistema de Apontamento de Horas

Aplicacao React para transformar relatos diarios em lancamentos de horas, revisar e classificar atividades, consolidar relatorios e enviar worklogs ao Jira.

## Executar localmente

Requer Node.js e npm.

```bash
npm install
npm run dev
```

Para gerar a versao de producao, execute `npm run build`.

## Estrutura

- `src/App.jsx`: interface React, autenticacao e fluxos da aplicacao.
- `src/main.jsx`: inicializacao do React.
- `styles.css`: estilos da interface.
- `cards.js`, `parser.js` e `service.js`: catalogo de cards, interpretacao de relatos e persistencia/integracao Jira.

As contas, configuracoes do Jira e apontamentos continuam armazenados no `localStorage` do navegador. A conta inicial e `admin`, senha `123`.
