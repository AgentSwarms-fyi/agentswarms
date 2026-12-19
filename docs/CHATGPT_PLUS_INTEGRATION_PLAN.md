# План интеграции ChatGPT Plus с AgentSwarms

Под «OpenAPI» в этом документе понимается официальная документация OpenAI. Реализация должна использовать официальный Sign in with ChatGPT для open-source/self-hosted приложений.

Статус: вариант A реализован на ветке `feat/chatgpt-plan-provider`; вариант B
(Codex app-server) оставлен отдельной будущей интеграцией и в этот runtime не
встраивается.

## Source of truth

- [Sign in with ChatGPT — Quickstart](https://developers.openai.com/siwc/quickstart)
- [OpenAI Cookbook: Integrating Sign in with ChatGPT in your open-source app](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)
- [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
- [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)
- [Codex app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)

## Eligibility и Preview

По актуальной документации ChatGPT plan usage доступен open-source инструментам и личным приложениям, работающим локально. Для платного или удалённо размещённого сервиса нельзя автоматически считать интеграцию разрешённой: требуется отдельная проверка/заявка OpenAI.

AgentSwarms распространяется под Elastic License 2.0 и сам проект называет себя source-available. Поэтому перед реализацией нужно отдельно подтвердить, что конкретная локальная установка пользователя подпадает под разрешённый сценарий personal/local tool. Нельзя делать вывод о допуске для публичного hosted-сервиса только из того, что OAuth-flow технически доступен.

Интеграция не должна использовать браузерную автоматизацию ChatGPT, cookies, внутренние `backend-api` endpoint'ы, scraping, пароль пользователя или токены, извлечённые из Codex CLI, ChatGPT Desktop или другого приложения.

## Вариант A — ChatGPT Subscription Provider

Сделать отдельного провайдера `ChatGPT plan`, а не переиспользовать текущий `OpenAI API key`. Это разные механизмы авторизации, endpoint'ы и ограничения.

Интеграция будет работать по цепочке:

```text
ChatGPT Plus → OAuth → access token → https://api.openai.com/v1/responses
```

Автоматизация браузера ChatGPT, cookies, `backend-api`, парсинг чатов и передача пароля не используются. OpenAI рекомендует публичный Responses API, а не внутренние endpoint'ы ChatGPT.

Официальная документация:

- [Sign in with ChatGPT — Quickstart](https://developers.openai.com/siwc/quickstart)
- [ChatGPT plan usage in open-source apps](https://developers.openai.com/siwc/token-sharing-open-source)
- [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)

## Вариант B — Codex Harness через Codex app-server

Это отдельная интеграция с официальным Codex app-server через документированный JSON-RPC over stdio. Вариант B не смешивается с provider loop варианта A.

Codex app-server управляет thread/session lifecycle, контекстом Codex, агентским циклом, Codex tools/MCP, sandbox, approvals и событиями выполнения. AgentSwarms выступает внешним оркестратором: запускает app-server, отправляет JSON-RPC-сообщения, отображает события и связывает результат с собственными сущностями.

Важное уточнение по документации: app-server не освобождает внешнее приложение от управления OAuth-токеном. AgentSwarms должен передать `ACCESS_TOKEN` дочернему процессу и сам выполнять refresh; после обновления токена app-server перезапускается, затем разговор продолжается через `thread/resume`.

Конфигурация должна использовать Responses provider `openai_chatgpt_plan` с `base_url="https://api.openai.com/v1"`, `env_key="ACCESS_TOKEN"`, `wire_api="responses"`, `requires_openai_auth=false` и `supports_websockets=false`. `model/list` можно использовать для заполнения picker, но его каталог не считать entitlement-проверкой: доступ к выбранной модели подтверждается только успешно завершённым inference turn.

Минимальный протокол варианта B:

1. Запустить `codex app-server --listen stdio://` с Responses provider `openai_chatgpt_plan`.
2. Передать `ACCESS_TOKEN` через окружение дочернего процесса.
3. Выполнить `initialize`, затем `initialized`.
4. Создать `thread/start` и сохранить `thread.id`.
5. Запускать задачи через `turn/start`.
6. Отображать `item/agentMessage/delta`.
7. Считать успешным только `turn/completed` со статусом `completed`.
8. После refresh перезапустить app-server и продолжить через `thread/resume`.

Codex должен владеть своим context/tool/sandbox/approval lifecycle. AgentSwarms не должен параллельно подменять эти же механизмы собственным Responses loop.

### `codex exec --json`

Рассматривать только как ограниченный вариант для одноразовых задач, background/CI jobs, evals и автоматизированного тестирования. JSONL-вывод удобен для обработки результата, но `codex exec --json` не заменяет интерактивный AgentSwarms runtime или Codex app-server.

## План выполнения

### 1. Зафиксировать границы интеграции

- Работает только для локального/self-hosted AgentSwarms.
- Авторизация отдельная для каждого пользователя.
- Plus-план пользователя не превращается в общий ключ для всех.
- В публичных anonymous embeds и общих gateway-ключах использование чужого Plus отключается.
- Сохраняются текущие правила AgentSwarms: IAM, бюджеты, audit log, owner-scoping, server-side credentials и SSRF-защита.

Полезные внутренние правила проекта:

- [`docs/engineering/02-agent-runtime.md`](./engineering/02-agent-runtime.md)
- [`docs/engineering/03-swarm-runtime.md`](./engineering/03-swarm-runtime.md)
- [`docs/engineering/05-security-model.md`](./engineering/05-security-model.md)

### 2. Добавить официальный OAuth-flow

В разделе Integrations появится кнопка `Continue with ChatGPT`.

Flow:

1. Создать и сохранить стабильный `ext_agent_host_id` для локальной установки.
2. При первой регистрации использовать `client_id=dynamic_agent_client` и постоянный `agent_name_hint` с фактическим именем приложения.
3. Сгенерировать свежие `state`, `nonce` и PKCE для каждой попытки.
4. Запустить loopback listener и открыть официальный OAuth-экран OpenAI.
5. Использовать callback на `127.0.0.1`, например `http://127.0.0.1:1455/auth/callback`; не заменять его на `localhost`.
6. Запросить scopes `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct` и resource `https://api.openai.com/v1`.
7. Получить выданный OpenAI `client_id` и сохранить его до обмена authorization code.
8. Проверить `state`, подпись ID token через JWKS, issuer, audience, nonce, срок действия и `sub`.
9. Проверить фактически выданные scopes и разрешать Plus inference только при наличии `chatgpt.tokens.use.direct`.
10. Для повторного входа использовать сохранённый issued client ID, не `dynamic_agent_client`.

Документация: [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).

`dynamic_agent_client` используется только как entrypoint первичной регистрации. Его нельзя сохранять как постоянный client ID или использовать для token exchange. При повторной авторизации нужно использовать выданный OpenAI client ID, сохранять отдельные профили для разных аккаунтов/workspace и отклонять callback, если он вернул другой client ID.

### 3. Безопасно хранить сессию

- Access token, refresh token и ID token хранить только server-side.
- Использовать существующее зашифрованное хранилище credentials AgentSwarms.
- Не класть токены в `localStorage`, браузер, логи, traces, Git или URL.
- Реализовать refresh token rotation.
- При refresh атомарно заменять access token, expiry, scopes и rotating refresh token; сериализовать конкурентные refresh для одного профиля.
- При Disconnect отзывать refresh token через официальный revocation endpoint.
- При отзыве прекратить использование токенов и удалить их локально.
- В UI добавить состояние подключения, аккаунт, срок действия и кнопку отключения.

Документация: [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

### 4. Получать список моделей динамически

Не зашивать список GPT-моделей вручную.

После авторизации выполнять `GET /v1/models` с OAuth access token, показывать только модели с `visibility: "list"` и использовать переданный OpenAI `slug`. Каталог будет индивидуальным для конкретного ChatGPT-аккаунта.

Документация: [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference).

### 5. Подключить inference к AgentSwarms

Для этого провайдера использовать:

- `POST https://api.openai.com/v1/responses`;
- `Authorization: Bearer <access_token>`;
- `store: false`;
- `stream: true`;
- полную историю в `input`;
- `instructions` или developer messages вместо обычного system message;
- обработку stream-событий до обязательного `response.completed`.

Текущий AgentSwarms runtime работает через OpenAI-compatible Chat Completions, поэтому потребуется отдельный Responses adapter и преобразование:

```text
AgentSwarms messages/tools
  → Responses input/tools
  → Responses events
  → AgentSwarms stream/tool loop
```

В реализации добавлены `src/utils/chatgptPlan.server.ts` и отдельный provider
`chatgpt_plan`. Upstream остаётся официальным Responses stream, а наружу
подаётся совместимый SSE-поток AgentSwarms. Для локальных function tools
используется документированный `additional_tools` input item; top-level
`tools`, hosted MCP и OpenAI-hosted tools для этого маршрута не отправляются.

### 6. Сохранить работу инструментов и swarm-логики

Локальные инструменты AgentSwarms можно подключать как function/custom tools, но выполнять их должен сам AgentSwarms server:

- с текущим `userId`;
- с IAM-проверками;
- с owner-scoping для headless swarm runs;
- с существующими guardrails, approvals и SSRF-защитой;
- без передачи секретов модели.

Hosted tools OpenAI использовать не планируется.

### 7. Учесть ограничения ChatGPT Plus

По текущей официальной документации для этого режима нельзя использовать:

- `temperature`;
- `max_output_tokens`;
- `max_tool_calls`;
- `previous_response_id`;
- persistent Responses storage;
- `background`, `conversation`, `metadata`, `moderation`, `multi_agent`, `prompt`, `prompt_cache_retention`, `safety_identifier`, `top_logprobs`, `top_p`, `truncation`, `user`;
- hosted MCP/connectors;
- File Search;
- Code Interpreter;
- native computer use;
- image generation;
- audio/video input и transcription API;
- Files API;
- Responses `tool_search`.

`temperature` и `maxTokens` из общих настроек AgentSwarms намеренно не
переносятся в ChatGPT plan request: Preview их отвергает.

### Реализованные файлы

- `supabase/migrations/20270103000000_chatgpt_plan_connections.sql` — отдельные
  профили, OAuth-attempts и стабильный host id.
- `src/utils/chatgptPlan.server.ts` — OAuth/PKCE, JWKS validation, refresh
  rotation, revocation, models и Responses adapter.
- `src/utils/chatgptPlan.functions.ts` и
  `src/components/integrations/ChatGPTPlanCard.tsx` — server-only управление
  профилями и UI `Continue with ChatGPT`.
- `src/routes/api/chatgpt.callback.ts` — loopback callback.

Custom/local tools допустимы, поэтому базовые инструменты AgentSwarms и swarm nodes можно сохранить. Ограниченные функции нужно отключать для этого провайдера или показывать как недоступные, а не отправлять неподдерживаемые параметры.

Документация: [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

### 8. Обработать ошибки и лимиты

Не делать автоматический fallback на API key или другого провайдера после ошибки Plus.

Отдельно обрабатывать:

- отсутствие согласия на использование плана;
- `401/403` — авторизация или политика;
- `429` — лимит плана;
- `503` — временная недоступность;
- `subscription_sharing_user_not_eligible`;
- `subscription_sharing_usage_limit_exceeded`;
- `subscription_sharing_unsupported_capability`.

Пользователю показывать ссылку на ChatGPT Settings → Usage. Лимит Plus общий для ChatGPT и всех подключённых open-source приложений.

Документация: [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery).

Ошибки использования плана должны останавливать inference. Нельзя молча переключать запрос на API key, другой provider или другую тарификацию.

### 9. Порядок реализации и тестирования

1. OAuth sign-in и защищённое хранение credentials.
2. Получение моделей.
3. Простой текстовый Agent Chat без tools.
4. Streaming и обработка ошибок.
5. Один локальный AgentSwarms tool.
6. Агент с RAG/knowledge base.
7. Swarm с несколькими agent nodes.
8. Scheduled/headless swarm от имени владельца.
9. Проверка запрета anonymous embed.
10. Регрессия существующих OpenAI/API-key провайдеров.
11. Typecheck, unit-тесты, integration-тесты и production build.

## Рекомендуемый порядок

1. Сначала пройти eligibility/Preview-проверку для локального AgentSwarms под текущей лицензией.
2. Реализовать и протестировать вариант A как основной путь для существующих AgentSwarms agents/swarms.
3. Оставить вариант B отдельной интеграцией для Codex-native coding tasks и Codex sandbox/approvals.
4. `codex exec --json` использовать только для ограниченных one-shot задач, evals и CI.
5. Не объединять provider A и Codex Harness B в один runtime или один формат состояния без отдельного архитектурного решения.

## Итоговая цель

Получить официальную OAuth-интеграцию OpenAI для open-source приложения, которая использует ChatGPT Plus через Responses API и при этом сохраняет модель безопасности, маршрутизацию, инструменты и правила выполнения AgentSwarms.

Интеграция не должна эмулировать браузерную версию ChatGPT и не должна использовать внутренние API ChatGPT.
