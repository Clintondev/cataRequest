# Network Auditor — Guia de Uso

## Sumário

1. [Instalação](#1-instalação)
2. [Interface do Popup](#2-interface-do-popup)
3. [Iniciando uma captura](#3-iniciando-uma-captura)
4. [Configurando filtros](#4-configurando-filtros)
5. [Página de Histórico](#5-página-de-histórico)
6. [Exportando dados](#6-exportando-dados)
7. [Página de Opções](#7-página-de-opções)
8. [Limpeza de dados](#8-limpeza-de-dados)
9. [Exemplos de configuração](#9-exemplos-de-configuração)
10. [Perguntas frequentes](#10-perguntas-frequentes)

---

## 1. Instalação

### Pré-requisitos

- Google Chrome versão **112 ou superior**
- Acesso à pasta com os arquivos da extensão

### Passo a passo

1. Abra o Chrome e navegue para `chrome://extensions`
2. No canto superior direito, ative o **Modo do desenvolvedor**

   ![Modo desenvolvedor](https://developer.chrome.com/static/docs/extensions/get-started/tutorial/hello-world/image/toggle.png)

3. Clique em **Carregar sem compactação** (_Load unpacked_)
4. Selecione a pasta raiz do projeto (`cataRequest/`)
5. A extensão aparecerá na lista com o nome **Network Auditor**
6. Fixe o ícone na barra de ferramentas clicando no ícone de quebra-cabeça → botão de fixar ao lado de **Network Auditor**

### Recarregar após atualizações

Sempre que modificar o `service-worker.js`, clique em **Atualizar** (ícone de reload) na entrada da extensão em `chrome://extensions`. Para popup e páginas HTML, fechar e reabrir é suficiente.

---

## 2. Interface do Popup

O popup é a interface principal. Acesse clicando no ícone da extensão na barra do Chrome.

```
┌─────────────────────────────────┐
│  Network Auditor          [●]   │  ← status dot (verde = capturando)
│  https://meusite.com            │  ← URL da aba ativa
├─────────────────────────────────┤
│  [ Iniciar captura ]            │  ← botão principal
│  Registros: 0                   │  ← contador ao vivo
├─────────────────────────────────┤
│  ▼ Filtros                      │  ← seção colapsável
│    Domínios: ...                │
│    Métodos: ☑GET ☑POST ...      │
│    URL contém: ...              │
│    URL blocklist: ...           │
│    Status: ☑2xx ☑4xx ☑5xx       │
│    Tipos: ☑json ☑xhr ☑fetch ...  │
│    Max body: [1048576]          │
│    ☑ Mascarar headers sensíveis │
│    ☐ Capturar body da request   │
├─────────────────────────────────┤
│  [Exportar]  [Limpar]           │
│  [Abrir Histórico]              │
└─────────────────────────────────┘
```

### Indicadores de status

| Cor do ponto | Significado |
|---|---|
| 🟢 Verde | Captura ativa |
| 🔴 Vermelho | Captura parada |

---

## 3. Iniciando uma captura

### Captura básica (sem filtros)

1. Navegue até a aba que deseja auditar
2. Clique no ícone da extensão para abrir o popup
3. Clique em **Iniciar captura**
4. Um **banner amarelo** aparecerá no topo da aba com o texto _"O Chrome DevTools está a depurar esta extensão"_ — isso é **normal e esperado**; é um aviso de segurança nativo do Chrome
5. Use o site normalmente — todas as requisições HTTP/S serão capturadas
6. O contador de **Registros** se atualizará a cada 2 segundos
7. Quando terminar, clique em **Parar captura**

> **Atenção:** O banner amarelo não pode ser removido — ele faz parte do modelo de segurança do Chrome para alertar o usuário que o debugger está ativo. Ele desaparece automaticamente ao parar a captura.

### O que é capturado por padrão

Sem nenhum filtro configurado, a extensão captura **todas** as requisições da aba ativa:

- Método, URL, status HTTP
- Headers de request e response
- Body da response (limitado a 1 MB por padrão)
- MIME type e resource type
- Tamanho da resposta
- IP remoto, flags de cache e service worker

### Capturando em outra aba

A captura sempre começa pela **aba ativa no momento em que você clica em Iniciar**. Para capturar uma aba diferente, alterne para ela antes de abrir o popup e iniciar.

---

## 4. Configurando filtros

Os filtros são exibidos na seção colapsável **Filtros** do popup. Eles são aplicados em ordem crescente de custo computacional, maximizando performance.

### Domínios

Restringe a captura a domínios específicos. Um por linha ou separados por vírgula.

```
app.meusite.com
api.meusite.com
```

- Deixar em branco = captura qualquer domínio
- A comparação é feita contra o `hostname` da URL (sem porta)

### Métodos HTTP

Checkboxes para: `GET`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`

- Nenhum marcado = captura todos os métodos

### URL contém (_allowlist_)

Captura apenas requisições cujas URLs contenham **qualquer** um dos termos listados. Um por linha.

```
/api/
/checkout
/pagamento
```

- Deixar em branco = todas as URLs passam

### URL blocklist

**Sempre vence** sobre a allowlist. Requisições que contenham qualquer um dos termos são **descartadas**.

```
/analytics
hotjar
sentry
facebook
googletagmanager
```

### Ranges de status

| Opção | Captura |
|---|---|
| `2xx` | 200–299 (sucesso) |
| `3xx` | 300–399 (redirecionamentos) |
| `4xx` | 400–499 (erros do cliente) |
| `5xx` | 500–599 (erros do servidor) |

- Nenhum marcado = todos os status
- Múltiplos selecionados = OR (qualquer um dos marcados)

### Tipos de recurso

| Tipo | O que captura |
|---|---|
| `json` | `application/json`, `application/ld+json` |
| `html` | `text/html` |
| `script` | `application/javascript`, `text/javascript` |
| `stylesheet` | `text/css` |
| `xhr` | Requisições XHR (detectado pelo CDP) |
| `fetch` | Requisições Fetch API |
| `image` | `image/*` |
| `font` | `font/*` |

- Nenhum marcado = todos os tipos

### Tamanho máximo do body (`maxBodyBytes`)

Limite em bytes para o body da response. Bodies acima deste limite são descartados; os metadados (headers, status, URL) são preservados com `bodySkippedReason: "max_size_exceeded"`.

| Valor | Equivalente |
|---|---|
| `102400` | 100 KB |
| `524288` | 512 KB |
| `1048576` | 1 MB (padrão) |
| `5242880` | 5 MB |

### Mascarar headers sensíveis

Quando ativado, substitui por `"***"` os seguintes dados antes de persistir:

**Headers:**
- `Authorization`
- `Cookie`
- `Set-Cookie`
- `X-Api-Key`
- `X-Auth-Token`

**Query params:**
- `token`, `access_token`
- `session`, `key`
- `api_key`, `secret`

> **Recomendação:** mantenha sempre ativado ao trabalhar com APIs autenticadas.

### Capturar body da request

Quando ativado, captura também o corpo das requisições enviadas (POST body, JSON de request, etc.).

---

## 5. Página de Histórico

Acesse clicando em **Abrir Histórico** no popup. Abre em uma nova aba.

### Visão geral da tabela

Cada linha exibe:

| Coluna | Descrição |
|---|---|
| **Horário** | Timestamp local (HH:MM:SS) |
| **Método** | GET / POST / etc. com cor |
| **Status** | Código HTTP com cor (verde=2xx, amarelo=3xx, vermelho=4xx/5xx) |
| **MIME** | Tipo do conteúdo |
| **Tamanho** | Em KB/MB |
| **URL** | Truncada para caber na tela |

### Filtros da página de histórico

- **Sessão:** dropdown para selecionar qual sessão visualizar
- **Busca por URL:** campo de texto — filtra as linhas exibidas por substring da URL

### Detalhe de uma requisição

Clique em qualquer linha para expandir o painel de detalhes:

```
┌──────────────────────────────────────────────┐
│ GET https://api.meusite.com/v1/produtos       │
│ Status: 200 OK  │  application/json  │  4 KB  │
├──────────────────────────────────────────────┤
│ REQUEST HEADERS                              │
│  Accept: application/json                   │
│  Authorization: ***                          │
│  ...                                         │
├──────────────────────────────────────────────┤
│ RESPONSE HEADERS                             │
│  Content-Type: application/json              │
│  Cache-Control: no-cache                     │
│  ...                                         │
├──────────────────────────────────────────────┤
│ REQUEST BODY                                 │
│  (vazio)                                     │
├──────────────────────────────────────────────┤
│ RESPONSE BODY                                │
│  {                                           │
│    "produtos": [...]                         │
│  }                                           │
└──────────────────────────────────────────────┘
```

- Bodies binários são exibidos como `[dado binário — base64]`
- Bodies acima do limite aparecem como `[body não capturado: max_size_exceeded]`

### Paginação

50 registros por página. Use os botões **Anterior** / **Próxima** para navegar.

---

## 6. Exportando dados

### Via popup

1. Com uma sessão ativa ou parada, clique em **Exportar** no popup
2. O Chrome abrirá o diálogo de download padrão
3. O arquivo `.jsonl` será salvo na pasta de downloads configurada no Chrome

### Formato JSONL

Cada linha do arquivo é um objeto JSON independente representando uma requisição:

```jsonl
{"id":"uuid-1","sessionId":"sess_2026_03_20_001","url":"https://api.meusite.com/v1/produtos","method":"GET","status":200,"mimeType":"application/json","bodyText":"{\"produtos\":[...]}","timestamp":"2026-03-20T14:32:10.123Z",...}
{"id":"uuid-2","sessionId":"sess_2026_03_20_001","url":"https://api.meusite.com/v1/carrinho","method":"POST","status":201,...}
```

### Estrutura completa de um registro

```json
{
  "id": "3f8a1b2c-...",
  "sessionId": "sess_2026_03_20_001",
  "tabId": 42,
  "requestId": "12345.1",
  "timestamp": "2026-03-20T14:32:10.123Z",
  "url": "https://api.meusite.com/v1/produtos",
  "method": "GET",
  "status": 200,
  "statusText": "OK",
  "mimeType": "application/json",
  "resourceType": "XHR",
  "requestHeaders": {
    "Accept": "application/json",
    "Authorization": "***"
  },
  "responseHeaders": {
    "Content-Type": "application/json",
    "Content-Length": "4096"
  },
  "requestBodyText": null,
  "bodyText": "{\"produtos\": [...]}",
  "bodyBase64": null,
  "isBinary": false,
  "responseSize": 4096,
  "fromDiskCache": false,
  "fromServiceWorker": false,
  "remoteIPAddress": "203.0.113.5",
  "captureError": null,
  "bodySkippedReason": null
}
```

### Nome do arquivo exportado

```
network-auditor_sess_2026_03_20_001.jsonl
```

---

## 7. Página de Opções

Acesse via `chrome://extensions` → **Network Auditor** → **Detalhes** → **Opções da extensão**, ou clique com o botão direito no ícone → **Opções**.

Permite configurar os **filtros padrão** que serão pré-carregados no popup em novas sessões. Útil para quem sempre audita o mesmo domínio ou conjunto de APIs.

- Edite os filtros
- Clique em **Salvar configurações**
- Na próxima vez que abrir o popup, os filtros já estarão preenchidos

---

## 8. Limpeza de dados

### Limpar sessão atual

No popup, clique em **Limpar**. Remove todos os registros da sessão ativa do IndexedDB local da extensão.

### Limpar sessão específica

Na página de Histórico, selecione a sessão no dropdown e clique em **Limpar sessão**.

### Limpar tudo

Para remover todos os dados da extensão (todas as sessões):

1. `chrome://extensions` → **Network Auditor** → **Detalhes**
2. Role até **Dados do site** → **Limpar dados**

Ou desinstale e reinstale a extensão.

---

## 9. Exemplos de configuração

### Auditar apenas chamadas de API

```
Domínios:      api.meusite.com
URL contém:    /v1/
               /v2/
URL blocklist: /health
               /ping
Métodos:       ☑ GET  ☑ POST  ☑ PUT  ☑ DELETE
Status:        ☑ 2xx  ☑ 4xx  ☑ 5xx
Tipos:         ☑ json  ☑ xhr  ☑ fetch
Max body:      1048576
Mascarar:      ☑
```

### Capturar apenas erros

```
Status:        ☑ 4xx  ☑ 5xx
Tipos:         (todos desmarcados)
Max body:      524288
```

### Debug de checkout com body completo

```
Domínios:      app.meusite.com
URL contém:    /checkout
               /pagamento
               /pedido
Métodos:       ☑ POST  ☑ PUT
Status:        (todos desmarcados)
Tipos:         ☑ json  ☑ xhr  ☑ fetch
Max body:      5242880
Mascarar:      ☐  ← desabilitar para ver tokens (apenas em ambiente de dev!)
Capturar body: ☑
```

### Ignorar tracking e analytics

```
URL blocklist: google-analytics
               googletagmanager
               hotjar
               sentry
               mixpanel
               facebook
               twitter
               amplitude
               segment
```

---

## 10. Perguntas frequentes

**P: O banner amarelo atrapalha o uso do site?**
Não. É apenas um aviso visual. O comportamento do site não é afetado.

**P: A extensão modifica minhas requisições?**
Não. A extensão opera em modo somente-leitura via CDP. Nenhuma requisição é alterada, bloqueada ou injetada.

**P: Outras abas abertas são capturadas?**
Não. A captura é estritamente limitada à aba selecionada no momento de **Iniciar captura**.

**P: Os dados ficam onde?**
Todos os dados ficam no **IndexedDB local da extensão**, no seu navegador. Nenhum dado é enviado para servidores externos.

**P: O que acontece se o service worker reiniciar?**
O Chrome pode encerrar service workers inativos. A extensão reidrata o estado de sessão do `chrome.storage.session` ao acordar — o IndexedDB é preservado e a captura continua após o reload. Requisições em trânsito no momento do reinício são perdidas, mas os dados já persistidos são mantidos.

**P: Posso capturar requisições HTTPS?**
Sim. O CDP opera após o TLS ser resolvido pelo Chrome, portanto captura tanto HTTP quanto HTTPS com o conteúdo em texto claro.

**P: O arquivo JSONL pode ser importado em alguma ferramenta?**
Sim. JSONL é compatível com:
- **jq** — `cat records.jsonl | jq 'select(.status >= 400)'`
- **Python** — `json.loads(line)` em um loop
- **DuckDB** — `SELECT * FROM read_ndjson('records.jsonl')`
- **Postman** — com script de importação
- Qualquer editor de texto

**P: Como filtrar o JSONL por status de erro?**
```bash
# Todos os erros 4xx e 5xx
cat network-auditor_sess_2026_03_20_001.jsonl | jq 'select(.status >= 400)'

# Apenas POST com erro
cat network-auditor_sess_2026_03_20_001.jsonl | jq 'select(.method == "POST" and .status >= 400)'

# Resumo por URL
cat network-auditor_sess_2026_03_20_001.jsonl | jq -r '"\(.status) \(.method) \(.url)"'
```
