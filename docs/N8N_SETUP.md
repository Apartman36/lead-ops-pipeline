# Настройка n8n

Инструкция по подключению n8n к Lead Ops Pipeline: импорт workflow, доступ к PostgreSQL, токен HubSpot, активация вебхука и сквозная проверка.

Предполагается, что стек уже запущен командой `docker compose up -d`, а в `.env` заданы параметры PostgreSQL. Если вы ещё не подключали HubSpot, сначала пройдите [HUBSPOT_SETUP.md](HUBSPOT_SETUP.md): в live-режиме workflow отправляет контакты и сделки туда.

## Что делает workflow

Файл `n8n/workflows/lead-intake-hubspot-pg.json` содержит workflow `lead-intake-hubspot-pg`:

1. принимает лид на вебхуке `POST /webhook/lead-intake`;
2. создаёт или обновляет контакт и сделку в HubSpot CRM v3;
3. записывает события конвейера в PostgreSQL и обновляет статус синхронизации лида.

Проверку полей, ICP-скор, сегментацию и маршрутизацию выполняет приложение до отправки лида в n8n — workflow получает уже готовые `icp_score`, `segment`, `priority` и `routing_owner`.

## Шаг 1. Откройте n8n

1. Перейдите на [http://localhost:5678](http://localhost:5678).
2. При первом запуске создайте владельца инстанса: email, имя и пароль. Эти данные хранятся только в вашем локальном n8n.
3. Анкеты и приглашения команды можно пропустить.

Не открывайте порт 5678 в интернет: у локального n8n нет дополнительной защиты, кроме входа владельца.

## Шаг 2. Импортируйте workflow

1. В левом меню откройте **Workflows**.
2. Нажмите **+** → **Create workflow**, затем в меню `...` справа вверху выберите **Import from File**.
3. Выберите файл `n8n/workflows/lead-intake-hubspot-pg.json` из папки проекта.
4. Проверьте, что в Webhook-ноде указан путь `lead-intake` и метод `POST`.
5. Нажмите **Save**.

## Шаг 3. Настройте доступ к PostgreSQL

Workflow пишет события в базу `leadops` на сервисе `postgres` внутри Docker-сети.

1. В левом меню откройте **Credentials** → **Add credential** → **Postgres**.
2. Заполните поля:
    - **Host:** `postgres`
    - **Database:** `leadops`
    - **User:** `leadops`
    - **Password:** значение `POSTGRES_PASSWORD` из `.env`
    - **Port:** `5432`
    - **SSL:** отключён

3. Нажмите **Save** / **Test connection**. Должно появиться сообщение об успешном подключении.
4. Вернитесь в workflow и в каждой ноде, которая работает с базой, выберите созданный credential.

Имя хоста — именно `postgres`, а не `localhost`: `localhost` внутри контейнера n8n указывает на сам контейнер, а не на базу.

## Шаг 4. Пропишите HUBSPOT_ACCESS_TOKEN

В `.env` должны быть строки:

```dotenv
HUBSPOT_MODE=live
HUBSPOT_ACCESS_TOKEN=pat-na1-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

В Docker токен передаётся в контейнер n8n из `.env`. После изменения файла пересоздайте контейнер:

```bash
docker compose up -d --force-recreate n8n
```

Проверьте, что переменная видна внутри контейнера, не выводя её значение:

```bash
docker compose exec n8n sh -c 'test -n "$HUBSPOT_ACCESS_TOKEN" && echo "token present"'
```

Если workflow читает токен из выражения `$env.HUBSPOT_ACCESS_TOKEN`, этого достаточно. Если ноды HubSpot или HTTP Request помечены как «credential not set», создайте credential вручную:

- **HubSpot App Token** — для ноды HubSpot: **Credentials** → **Add credential** → **HubSpot App Token** → вставьте токен `pat-na1-...` → **Save**.
- **Header Auth** — для ноды HTTP Request: **Credentials** → **Add credential** → **Header Auth**, Name: `Authorization`, Value: `Bearer pat-na1-...` → **Save**.

Затем выберите созданный credential в соответствующих нодах workflow.

Не вписывайте токен прямо в поля ноды: он попадёт в экспорт workflow и в git.

## Шаг 5. Активируйте workflow

1. Откройте workflow `lead-intake-hubspot-pg`.
2. Нажмите **Save**, если ещё не сохраняли.
3. Переключите тумблер **Inactive → Active** в правом верхнем углу.

После активации у Webhook-ноды появится **Production URL**:

```text
http://localhost:5678/webhook/lead-intake
```

Ссылка `/webhook-test/lead-intake` — тестовая: она работает, только пока в редакторе нажата кнопка **Listen for test event**. Для приложения нужен Production URL.

## Шаг 6. Укажите адрес вебхука в .env

В `.env` добавьте:

```dotenv
FORWARD_TO_N8N=true
N8N_WEBHOOK_URL=http://n8n:5678/webhook/lead-intake
```

`FORWARD_TO_N8N=true` переключает приложение на отправку лидов в n8n. Пока флаг равен `false`, заявки идут напрямую в HubSpot из приложения, а workflow остаётся в стороне. Без этого флага `N8N_WEBHOOK_URL` не используется.

`n8n` — имя сервиса в `docker-compose.yml`. Приложение ходит на него по внутренней сети Docker, поэтому `localhost` здесь не подойдёт.

Если приложение запущено без Docker (`npm start` на хосте), используйте:

```dotenv
FORWARD_TO_N8N=true
N8N_WEBHOOK_URL=http://localhost:5678/webhook/lead-intake
```

Примените изменения:

```bash
docker compose up -d --force-recreate app
```

Проверить значение в контейнере:

```bash
docker compose exec app printenv N8N_WEBHOOK_URL
```

## Шаг 7. Проверьте сквозной сценарий

1. Откройте форму [http://localhost:3000](http://localhost:3000).
2. Отправьте заявку с уникальным email, например `n8n.test@example.com`.
3. В n8n откройте workflow → вкладка **Executions**. Появится запуск со статусом **Success**; раскройте его и проверьте, что все ноды зелёные.
4. Проверьте API приложения:

   ```bash
   curl -s http://localhost:3000/api/leads
   curl -s http://localhost:3000/api/stats
   ```

5. В тестовом портале HubSpot найдите контакт с этим email и связанную сделку.
6. Проверьте запись в PostgreSQL:

   ```bash
   docker compose exec postgres psql -U leadops -d leadops \
     -c "SELECT email, icp_score, segment, priority, routing_owner, sync_status FROM leads ORDER BY created_at DESC LIMIT 5;"

   docker compose exec postgres psql -U leadops -d leadops \
     -c "SELECT event_type, count(*) FROM pipeline_events GROUP BY 1 ORDER BY 2 DESC;"
   ```

   Лид должен быть в таблице `leads`, а в `pipeline_events` появятся события `form_submitted`, `validated_scored`, `n8n_forwarded`, `db_persisted` и события синхронизации с HubSpot. Аналитические представления можно посмотреть командой `\dv`.

7. Отправьте ту же заявку ещё раз. Новый контакт и новая сделка не должны создаваться: повторный лид с тем же email обновляет существующий.

Если запуск не появился, смотрите логи:

```bash
docker compose logs -f n8n
docker compose logs -f app
```

## Если что-то не работает

| Симптом | Причина | Что сделать |
| --- | --- | --- |
| Вебхук отвечает 404 | workflow не активирован или неверный путь | включите **Active**, проверьте Path `lead-intake` в Webhook-ноде |
| 404 на `/webhook-test/...` | тестовый URL без активного прослушивания | нажмите **Listen for test event** в редакторе или используйте Production URL |
| Приложение не достучалось до n8n | неверный `N8N_WEBHOOK_URL` или контейнеры не в одной сети | укажите `http://n8n:5678/webhook/lead-intake`, проверьте `docker compose ps` |
| Нет запусков в Executions | workflow не активен или приложение не перезапущено после изменения `.env` | активируйте workflow, выполните `docker compose up -d --force-recreate app` |
| Postgres: `ECONNREFUSED 127.0.0.1:5432` | в credential указан `localhost` | замените Host на `postgres` |
| Postgres: `password authentication failed` | пароль не совпадает с `.env` | скопируйте `POSTGRES_PASSWORD` из `.env` без кавычек |
| HubSpot: `401` | токен не попал в n8n или указан неверно | проверьте `HUBSPOT_ACCESS_TOKEN` и пересоздайте n8n |
| HubSpot: `403` | у Private App нет нужных scopes | включите четыре scope из HUBSPOT_SETUP.md |
| Ошибка доступа к `$env` | n8n блокирует переменные окружения | в self-hosted задайте `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` и пересоздайте n8n |
| После перезапуска workflow пропал | данные n8n не сохранились в volume | не удаляйте volume при `docker compose down`, не используйте `-v</BT> |

## Остановка и перезапуск

```bash
docker compose stop n8n      # остановить только n8n
docker compose up -d n8n     # запустить снова
```

Workflow и credentials хранятся в volume, который создаёт Docker Compose, поэтому переживают перезапуск контейнера. Экспорт workflow в репозитории должен оставаться без токенов и паролей.
