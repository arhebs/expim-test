# EXPIM · Задание №1. Архитектура управленческого учёта

**Один товар — один общий остаток для Ozon и WB.** Руководитель видит прибыль по каналам и может проследить её до продажи, удержаний и закупочных партий. Стоимость общего запаса не распределяется между площадками без данных о складах.

## 1. Путь данных

Модульный монолит с SQLite позволяет локально провести продажу, списать партии и записать событие одной транзакцией. Внешние API и обработчики событий не блокируют проведение операции. На схеме показана целевая система; границы первой версии приведены ниже.

```mermaid
flowchart LR
    OZ[Ozon Seller API] --> AD[Адаптеры площадок]
    WB[Wildberries API] --> AD
    AD --> RAW[Журнал загрузок и исходный JSON]
    RAW --> N[Нормализация и защита от дублей]
    N --> C
    M[Ручной ввод] --> C
    subgraph DB[Единая транзакция SQLite]
        C[Ядро: товары, партии, продажи, расходы] --> F[Расчёт FIFO]
        C --> O[Outbox: domain_events]
        F --> O
    end
    C --> R[SQL: прибыль и остатки]
    F --> R
    R --> API[API отчётов] --> UI[Кабинет собственника]
    R --> RO[SQL / MCP: только чтение] --> AI[ИИ-ассистенты и агенты]
    O --> E[Доставка событий]
    E --> AI
    E --> A[Автоматизация]
    E --> P[Закупки и склад]
    P -->|Команды поступления| C
```

| Статус | Таблицы | Назначение |
|---|---|---|
| Прототип v0.1 · активны | `marketplaces`, `products`, `marketplace_listings` | Справочники и соответствия артикулов |
| Прототип v0.1 · активны | `inventory_batches`, `sales`, `fifo_allocations`, `financial_transactions` | Поступления, завершённые продажи, списания и расходы по продажам |
| Прототип v0.1 · активна | `domain_events` | Запись событий в транзакции; доставка подписчикам отложена |
| Промышленная версия · схема готова | `sync_runs`, `raw_marketplace_events` | Загрузки из API, повторы, аудит исходных данных |
| Промышленная версия · схема готова | `returns`, `return_allocations` | Частичные возвраты, восстановление запасов и потери |

Это границы использования таблиц, а не перечень уже запущенных сервисов. В v0.1 также отложены расходы без продажи, закрытие периодов и обработка возвратов в отчётах.

## 2. Модель данных

[DDL SQLite](../server/src/db/schema.sql) задаёт точный состав ограничений, ключей и индексов. В диаграмме `UK` обозначает отдельный уникальный ключ либо участие в составном ключе. `domain_events` ссылается на разные типы объектов логически, без физического FK.

```mermaid
erDiagram
    marketplaces ||--o{ marketplace_listings : "публикует"
    products ||--o{ marketplace_listings : "имеет артикулы"
    marketplaces ||--o{ sync_runs : "источник"
    sync_runs ||--o{ raw_marketplace_events : "загружает"
    products ||--o{ inventory_batches : "поступает партиями"
    products ||--o{ sales : "продаётся"
    marketplaces ||--o{ sales : "канал"
    marketplace_listings o|--o{ sales : "внешний артикул"
    raw_marketplace_events o|--o{ sales : "основание"
    sales ||--o{ fifo_allocations : "списывает"
    inventory_batches ||--o{ fifo_allocations : "источник стоимости"
    products ||--o{ financial_transactions : "аналитика"
    marketplaces ||--o{ financial_transactions : "удерживает"
    sales o|--o{ financial_transactions : "расходы"
    raw_marketplace_events o|--o{ financial_transactions : "основание"
    sales ||--o{ returns : "исходная продажа"
    returns ||--o{ return_allocations : "разбивка"
    fifo_allocations ||--o{ return_allocations : "исходное списание"

    marketplaces {
        TEXT code PK
        TEXT name
        INTEGER is_active
    }
    products {
        INTEGER id PK
        TEXT internal_sku UK
        TEXT name
        TEXT category
        TEXT created_at
    }
    marketplace_listings {
        INTEGER id PK, UK
        INTEGER product_id FK, UK
        TEXT marketplace_code FK, UK
        TEXT external_sku UK
        TEXT barcode
    }
    sync_runs {
        INTEGER id PK, UK
        TEXT marketplace_code FK, UK
        TEXT entity_type UK
        TEXT started_at
        TEXT finished_at
        TEXT cursor
        TEXT watermark
        TEXT status
        INTEGER fetched_count
        INTEGER applied_count
        TEXT error_summary
    }
    raw_marketplace_events {
        INTEGER id PK, UK
        INTEGER sync_run_id FK
        TEXT marketplace_code FK, UK
        TEXT entity_type FK, UK
        TEXT external_id UK
        TEXT payload_hash UK
        TEXT payload_json
        TEXT created_at
    }
    inventory_batches {
        INTEGER id PK
        INTEGER product_id FK
        TEXT received_at
        INTEGER qty_received
        INTEGER unit_cost_kop
        TEXT source_doc
        TEXT note
        TEXT created_at
    }
    sales {
        INTEGER id PK, UK
        INTEGER product_id FK, UK
        TEXT marketplace_code FK, UK
        INTEGER listing_id FK
        TEXT external_order_id UK
        TEXT sold_at
        INTEGER qty
        INTEGER unit_price_kop
        TEXT status
        TEXT note
        INTEGER raw_event_id FK
        TEXT created_at
    }
    fifo_allocations {
        INTEGER id PK, UK
        INTEGER sale_id FK, UK
        INTEGER batch_id FK, UK
        INTEGER qty_allocated
        INTEGER unit_cost_kop
    }
    financial_transactions {
        INTEGER id PK
        INTEGER sale_id FK
        INTEGER product_id FK
        TEXT marketplace_code FK
        TEXT occurred_at
        TEXT tx_type
        INTEGER amount_kop
        TEXT external_tx_id UK
        INTEGER revision
        TEXT note
        INTEGER raw_event_id FK
    }
    returns {
        INTEGER id PK, UK
        INTEGER sale_id FK, UK
        TEXT returned_at
        INTEGER qty
        TEXT disposition
    }
    return_allocations {
        INTEGER return_id PK, FK
        INTEGER sale_id FK
        INTEGER fifo_allocation_id PK, FK
        INTEGER qty_allocated
    }
    domain_events {
        INTEGER id PK
        TEXT event_type
        TEXT aggregate_type
        INTEGER aggregate_id
        TEXT payload_json
        TEXT created_at
        TEXT processed_at
    }
```

## 3. Правила проведения и отчётности

- **Идентичность.** Внутренний SKU не зависит от канала. Пара `(marketplace_code, external_sku)` указывает на один товар. Составной FK не даст связать продажу с карточкой другого товара или площадки. Для ручной продажи допустим `listing_id = NULL`. Аналогично расход с `sale_id` обязан совпасть с продажей по товару и каналу.
- **Единицы.** Количество — целые штуки, деньги — целые копейки без погрешности двоичной дроби. На вводе проверяем диапазон произведений и итогов для знакового 64-битного целого. Даты операций — `YYYY-MM-DD`, условный год примера — **2026**. Технические метки — UTC. На каждом соединении до транзакции включаем `foreign_keys` и `recursive_triggers`.
- **FIFO.** Для товара сортируем движения по дате, в пределах дня сначала поступления, затем продажи, внутри группы — по `id`. Продажа расходует старейшие доступные партии независимо от канала. В `fifo_allocations` сохраняем количество и копию цены из партии для проверки расчёта и быстрого чтения без повторного FIFO. Например, продажа А на Ozon 05.12 списывает 800 + 1 000 ₽; на WB 06.12 остаётся цена 1 000 ₽.
- **Пересчёт.** В открытом периоде внутри `BEGIN IMMEDIATE` снимаем затронутые распределения, меняем документ и заново проводим историю товара с самой ранней затронутой даты. Триггеры проверяют партию, цену и верхние границы количества. Ядро до фиксации проверяет порядок FIFO, полное покрытие каждой продажи и отсутствие дефицита на любую дату. При ошибке откатывает всю операцию. В той же транзакции записывает событие.
- **[Прибыль по продажам](../server/src/sql/management_report.sql).** Отбираем `completed` по дате продажи включительно и площадке. Сначала отдельно суммируем списания и удержания по продаже, затем соединяем итоги: две партии и три расхода не дают шесть строк. Прибыль = выручка − себестоимость − сумма расходов. Отрицательной может быть только корректировка. Налоги и общехозяйственные расходы исключены по заданию. Маржа группы = 100 × сумма прибыли / сумма выручки; при нулевой выручке — `NULL`. Округление только при показе. `NULL` в себестоимости означает неполное списание: публикацию итогов нужно остановить. Канонический запрос хранится в `server/src/sql/`, [копия для проверки](../sql/management_report.sql) обновляется вместе с ним.
- **[Остаток на конец дня](../server/src/sql/inventory_as_of.sql).** Из поступивших к дате партий вычитаем только завершённые продажи до этой даты включительно. Начало периода и канал не ограничивают историю. Без возвратов: начальный запас + поступления = себестоимость продаж + конечный запас. Контроль на 07.12: 6 800 = 4 000 + 2 800 ₽.
- **Возвраты (следующий этап).** Для каждой части возврата фиксируем исходное списание той же продажи. Проверяем дату и лимит с учётом предыдущих возвратов. Сторнируем выручку и исходную себестоимость; `restocked` формирует доступную с даты возврата партию по исходной цене, `damaged` — убыток без прихода. Возврат денег и удержания отражаем отдельно. Нельзя просто исключить исходную продажу из прошлых отчётов: понадобятся движения возврата по дате и сохранение связанных распределений при пересчёте.

## 4. Интеграции и исправления

1. **Получение.** Планировщик вызывает отдельные адаптеры Ozon Seller API и Wildberries API. Каждый отвечает за авторизацию, лимиты, повтор временных ошибок и постраничную выборку. В `sync_runs` сохраняем тип данных, курсор, статус, счётчики и ошибку. Границу успешной загрузки (`watermark`) двигаем только после обработки всех страниц и сверки количества и сумм с отчётом площадки.
2. **Повторы.** Сохраняем исходный JSON без перезаписи. Ключ `(marketplace_code, entity_type, external_id, payload_hash)` отсеивает точный повтор; хеш — SHA-256 канонического JSON. Изменённое содержимое даёт новую запись. При повторной доставке проверяем и применение записи, чтобы восстановиться после сбоя между загрузкой и проведением.
3. **Нормализация.** Сопоставляем внешний SKU со справочником. Неизвестную карточку отправляем на сверку. Одна строка `sales` — одна товарная позиция: для многопозиционного заказа `external_order_id` кодирует заказ и строку. Глобальный `external_tx_id` включает код площадки. Перед обновлением проверяем версию источника, при изменении расхода повышаем `revision` и сохраняем ссылку на исходное событие.
4. **Задние даты.** Повторно читаем перекрывающееся окно и периодически сверяем более старые периоды (backfill). В открытом периоде пересчитываем затронутые продажи. В промышленной версии фиксируем закрытый снимок и проводим разницу в открытом периоде со ссылкой на оригинал. Для таких корректировок и расходов без заказа нужен отдельный поток по `occurred_at`, а не повторное включение в старую продажу.

## 5. Расширение системы

`domain_events` — транзакционный Outbox. После фиксации диспетчер публикует событие и отмечает `processed_at` после подтверждения. Доставка допускает повторы: подписчики устраняют дубли по `id` события. Закупки создают документы поступления через команды ядра, склад добавляет места хранения и движения, автоматизация подписывается на изменение остатка. ИИ-агенты получают события и доступ только на чтение к разрешённым отчётам через SQL/MCP. Команды изменения учёта проходят обычную проверку ядра. Для новой площадки понадобятся адаптер, расширение `CHECK` в справочнике и сопоставление SKU; формулы отчётности сохраняются.
