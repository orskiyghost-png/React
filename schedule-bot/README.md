# Расписание — Telegram-бот + виджет Scriptable

Telegram-бот присылает изменения расписания и вечернюю сводку бесплатно. Виджет для iPhone работает через Scriptable по подписке Telegram Stars (100 ⭐ / 30 дней). Внутри — админка и внутренний баланс ⭐.

Живой бот: [@nextpara_bot](https://t.me/nextpara_bot) · Worker: `https://schedule-widget-bot.orskiyghost.workers.dev`

## Что умеет

- **Оферта** `/offer` и `/terms` — страница с условиями, принимается до старта.
- **Капча и онбординг** — выбор источника и группы.
- **Три типа публикации расписания** — неделя, день, месяц. Автоопределение типа или рецепт в `sources.config`.
- **Уведомления** — при изменении расписания («Появилось расписание на 20.12», список изменений). Вкл/выкл, тихие часы, вечерняя сводка на завтра в 20:00 (с переносом из тихих часов).
- **Команды**: `/start`, `/today`, `/tomorrow`, `/week`, `/settings`, `/widget`, `/terms`, `/support`, `/delete_me`, `/admin` (только `ADMIN_TG_ID`).
- **Виджет Scriptable** — размеры small / medium / large, экран блокировки (inline / circular / rectangular), светлая / тёмная / авто тема, 5 акцентов, подсветка текущей пары с прогрессом, список пар дня, «Дальше», переключение на завтра после последней пары, пометка устаревших данных, экран истёкшей подписки со ссылкой в бота.
- **Оплата** — Telegram Stars: подписка с автопродлением (`createInvoiceLink`, `subscription_period: 2592000`), разовая покупка на 30 дней, оплата с внутреннего баланса ⭐, отмена продления (`editUserStarSubscription`), возврат (`refundStarPayment`).
- **Админка** — статистика, поиск и карточка пользователя, выдача/снятие виджета на N дней, баланс, блокировка, удаление данных, перевыпуск токена, возврат платежа, источники (список, перепарс, сброс рецепта, выключение, добавление), рассылка, журнал действий, ошибки.
- **Токен виджета** — секретный, у каждого пользователя свой. Worker отдаёт готовый скрипт по `GET /w/<token>.js` и JSON по `GET /w/<token>.json` (rate limit 120 запросов/мин на токен).

## Структура

```
schedule-bot/
  wrangler.jsonc            Worker, D1, Cron */5, Text-правило для *.widget.js
  src/index.ts              fetch-роутер, webhook, scheduled
  src/env.ts                типы Env, расписания, пользователя, источника
  src/mock.ts               демо-страницы /mock/week|day|month
  src/jobs.ts               cron-пайплайн
  src/db/schema.sql         схема D1
  src/lib/telegram.ts       Bot API
  src/lib/time.ts           Europe/Moscow, даты, тихие часы
  src/lib/db.ts             D1-хелперы
  src/schedule/parser.ts    парсер week/day/month + рецепт
  src/schedule/service.ts   загрузка, синк, детект изменений
  src/bot/ui.ts             экраны и клавиатуры
  src/bot/common.ts         Ctx, respond/say, токены
  src/bot/onboarding.ts     оферта → капча → источник → группа
  src/bot/payments.ts       Stars, баланс, возврат
  src/bot/admin.ts          админка
  src/bot/notify.ts         уведомления, сводки, рассылки, очистка
  src/widget/data.ts        JSON для виджета
  src/widget/scriptable.widget.js  сам виджет (сервер подставляет токен и URL)
  preview/index.html        HTML-превью всех размеров и состояний
  scripts/preview.mjs       локальный сервер превью
  test/                     vitest: парсер и мок-страницы
```

## Маршруты Worker

| Метод | Путь | Назначение |
| --- | --- | --- |
| POST | `/tg/<WEBHOOK_SECRET>` | Telegram webhook |
| GET | `/w/<token>.js` | Скрипт Scriptable с вшитым токеном |
| GET | `/w/<token>.json` | JSON расписания (кэш 5 мин на CDN) |
| GET | `/offer` | Публичная оферта |
| GET | `/mock/week`, `/mock/day`, `/mock/month` | Демо-страницы (динамические даты, UTC+3) |
| GET | `/health`, `/` | Проверка |

## Источники и парсер

Источник — запись в `sources`: `name`, `url`, `parser` (`auto` / `week` / `day` / `month`), `config` (JSON-рецепт), `enabled`. Добавлять через админку: «Админка → Источники → Добавить».

Рецепт `Recipe`:

```ts
type Recipe = {
  type?: "week" | "day" | "month";
  container?: string;   // CSS-селектор контейнера
  row?: string;         // селектор строки занятия
  cell?: string;        // селектор ячейки/блока
  weekStart?: string;   // дата понедельника для week без дат в заголовках
  date?: string;        // дата для day без даты в заголовке
  month?: number;       // 1–12 для month
  year?: number;
  skipGroups?: string[];// исключить группы
};
```

- `week` — таблица с заголовками дней недели/датами. Группы берутся из ссылок-названий групп.
- `day` — дата из заголовка, пары в ячейках/строках.
- `month` — сетка чисел месяца.
- Время нормализуется в `HH:MM`, вытаскиваются аудитория (`ауд. 302` / `302`), преподаватель и вид занятия (лекция, семинар, лабораторная, практика, консультация, зачёт, экзамен…).
- Если источник не распарсился ожидаемо — админ открывает источник, жмёт «Сбросить рецепт» и при необходимости вручную проставляет селекторы в `config`.

Демо-источники (`/mock/week`, `/mock/day`, `/mock/month`) уже засеяны в D1 и используют группы ИС-21, ИС-22, ПМ-21. Для реального сайта: пришли URL в админку (или в чат) — тип определится автоматически, при нетипичной вёрстке подберём селекторы в рецепте.

## Виджет Scriptable

1. Установи [Scriptable](https://scriptable.app) из App Store.
2. В боте: «Виджет» → оплати доступ → «Инструкция и лоадер». Токен персональный.
3. Скопируй лоадер (нажатием на строку):
   ```js
   await eval(await new Request("https://schedule-widget-bot.orskiyghost.workers.dev/w/<token>.js").loadString())
   ```
4. Scriptable → **+** → Script → вставь лоадер → запусти один раз. Затем добавь виджет Scriptable нужного размера на экран или экран блокировки.
5. Необязательно: в «Командах» автоматизация «Время суток» (например, 7:00 и 13:00) запускает этот скрипт в Scriptable, чтобы кэш обновлялся без открытия приложения.

Как работает:

- Скрипт кэширует JSON в `FileManager.local()` до 30 минут (истёкшая подписка — 1 минута). При недоступной сети показывает кэш с пометкой «данные могли устареть».
- Время и даты считаются локально по UTC+3 (или `utcOffsetMinutes` из ответа), тема `auto` учитывает `Device.isUsingDarkAppearance()`.
- `widget.refreshAfterDate` ставится на ближайшее событие сегодня (начало/конец пары) или на полночь.
- Истёкшая подписка: мягкий экран «Подписка закончилась» с кнопкой-ссылкой на бота (`widget.url`).
- Кнопка «Отключить продление» в разделе «Виджет» вызывает `editUserStarSubscription`.

Просмотр макета локально:

```bash
cd schedule-bot
npm run preview   # http://localhost:4173/
```

## Платежи (Telegram Stars)

- Валюта `XTR`. Подписка: `subscription_period: 2592000` (30 дней). Первый платёж и повторные списания приходят как `successful_payment`; дата окончания берётся из `subscription_expiration_date`. Повторные платежи дедуплицируются по `telegram_payment_charge_id`.
- Разовая покупка на 30 дней — без автопродления.
- Внутренний баланс ⭐: админ начисляет/списывает, пользователь платит с баланса кнопкой «Оплатить с баланса».
- Возврат — в админке кнопкой «Вернуть платёж» (`refundStarPayment`), подписка снимается.
- Цена и сроки — переменные Worker `WIDGET_PRICE`, `WIDGET_DAYS`.

## Админка

Доступ только для `ADMIN_TG_ID` (`7549243389`), в том же боте: команда `/admin` или кнопка в меню.

- Статистика: пользователи, новые за 7 дней, активные/отменённые подписки, доход, возвраты, сумма балансов, ошибки за 24 ч, расход ИИ, источники.
- Пользователь: поиск по ID / @username / имени; карточка с группами, подпиской, балансом, платежами, статусом.
- Действия: выдать 30 дней, выдать на срок, забрать виджет, начислить/списать баланс, заблокировать/разблокировать, удалить со всеми данными, перевыпустить токен, вернуть последний платёж.
- Источники: список, карточка, перепарс, сброс рецепта, включить/выключить, добавить URL с выбором типа (авто/неделя/день/месяц).
- Рассылка: подтверждение с числом получателей, отправка пачками по 20 в cron, отчёт админу по завершении.
- Журнал действий (`action_log`) и ошибки (`error_log`).

## Локальная разработка

Нужны Node 22+ и аккаунт Cloudflare.

```bash
cd schedule-bot
npm install
npm test            # vitest: парсер, рецепт, мок-страницы
npm run typecheck
npx wrangler d1 execute schedule-db --local --file=src/db/schema.sql
npm run dev         # wrangler dev
npm run preview     # макет виджета
```

## Деплой

Уже задеплоено:

- Worker `schedule-widget-bot` → `https://schedule-widget-bot.orskiyghost.workers.dev`
- D1 `schedule-db` (`database_id` прописан в `wrangler.jsonc`), схема применена.
- Cron `*/5 * * * *`: `syncAllDue` → `notifyChanges` → `sendSummaries` → `processBroadcasts` → `cleanup` (удаление старых записей rate limit, ошибок старше 60 дней и расписаний старше 14 дней).
- Секреты Worker: `BOT_TOKEN`, `WEBHOOK_SECRET`. Переменные в `wrangler.jsonc`: `ADMIN_TG_ID`, `TZ_NAME`, `WIDGET_PRICE`, `WIDGET_DAYS`, `BOT_USERNAME`, `PUBLIC_BASE_URL`.

Повторный ручной деплой:

```bash
cd schedule-bot
export CLOUDFLARE_API_TOKEN=...
npx wrangler deploy
```

Применить изменения схемы D1:

```bash
npx wrangler d1 execute schedule-db --remote --file=src/db/schema.sql
```

Вебхук и команды Telegram (после смены домена или секрета):

```bash
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H 'content-type: application/json' \
  -d '{"url":"https://<worker>/tg/<WEBHOOK_SECRET>","allowed_updates":["message","edited_message","callback_query","pre_checkout_query"]}'
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setMyCommands" \
  -H 'content-type: application/json' \
  -d '{"commands":[{"command":"start","description":"Главное меню"},{"command":"today","description":"Расписание на сегодня"},{"command":"tomorrow","description":"Расписание на завтра"},{"command":"week","description":"Расписание на неделю"},{"command":"settings","description":"Уведомления и вид"},{"command":"widget","description":"Виджет для iPhone"},{"command":"terms","description":"Оферта"},{"command":"support","description":"Поддержка"},{"command":"delete_me","description":"Удалить мои данные"}]}'
```

### Автодеплой GitHub Actions

`.github/workflows/deploy-bot.yml` запускается на push в `main` с изменениями в `schedule-bot/**` и вручную (`workflow_dispatch`): `npm ci` → `npm test` → `npm run typecheck` → `wrangler deploy`.

Секреты репозитория (Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN` — токен Cloudflare с правами Workers Scripts: Edit, D1: Edit (и Account Settings: Read).
- `CLOUDFLARE_ACCOUNT_ID` — ID аккаунта Cloudflare.

Секреты Worker (`BOT_TOKEN`, `WEBHOOK_SECRET`) живут в Cloudflare и при деплое не перезаписываются.

## Безопасность

- Токены и ключи, которые передавались в переписке (Cloudflare API token, R2 ключи, GitHub PAT, токен бота), считаются скомпрометированными — перевыпусти их в кабинетах Cloudflare, GitHub и через @BotFather (`/revoke`), затем обнови секреты Worker и GitHub Actions.
- `WEBHOOK_SECRET` проверяется по заголовку `X-Telegram-Bot-Api-Secret-Token` (если Telegram его прислал) и по секретному пути.
- Токен виджета можно перевыпустить в админке — старые URL сразу перестают работать.
- `/delete_me` удаляет пользователя, подписку, платежи и баланс из D1.
