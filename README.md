# DEADHEAT — Deadlock Demo Movement Heatmap

Upload a real Deadlock `.dem` replay → **`@deademx/engine`** (vendored in
`packages/deademx-engine`, MIT-лицензированное ядро deadem + авторское
Deadlock-расширение) walks Source 2 entities → interactive movement heatmap.
Никаких фейковых данных: либо настоящие записи из реплея, либо явная
структурированная ошибка.

## Как запустить / How to run

```bash
npm install          # однажды — ставит local-пакет file:packages/deademx-engine
npm run build        # production build
npm start            # http://localhost:3000
# или для разработки:
npm run dev
```

Открой `http://localhost:3000`, перетащи **настоящий `.dem`** (Steam → Deadlock →
Watch/Replays → Download). Реплеи весят 200–450 МБ — парсинг идёт локально и
занимает ~10–20 секунд.

### Проверка движка без UI

```bash
# структурированные ошибки на битых входах:
node scripts/engine_smoke.mjs

# полный прогон настоящего реплея (путь к .dem аргументом):
NODE_OPTIONS="--max-old-space-size=4096" node scripts/engine_real_test.mjs /path/to/match.dem
```

## Архитектура

```
UI (React/Tailwind, клиент)  ──multipart──▶  POST /api/parse  ──▶  @deademx/engine
      ▲                                                              │
      └──────────  { meta, players, records } | структурная ошибка ◀─┘
```

- `packages/deademx-engine` — **единственный** движок парсинга. Содержит
  вендоренное ядро Source 2 (send tables, string tables, packet entities),
  Deadlock (Citadel) protobuf-схемы и расширение `src/citadel/movement/`:
  - валидация заголовка `PBDEMS2\0` + разбор `CDemoFileHeader`;
  - отслеживание `CCitadelPlayerPawn` (+fallback `C_BasePlayerPawn` / `Citadel+Pawn`),
    чтение `m_vecOrigin`-семейства: векторные поля и квантованные компоненты
    `m_vecX/Y/Z` с композицией `CNetworkOriginCellCoordQuantizedVector`
    (`(cell-32)*512 + component`);
  - имя/команда через `CCitadelPlayerController` (`m_iszPlayerName`,
    `m_iTeamNum`, hero `m_nHeroID`) со связью по `m_hController`/`m_hPawn`;
  - сэмплирование ~1 раз/сек (stride = tickrate, 32–64 тика);
  - структурные ошибки `DemoParseError` (codes: `EMPTY_FILE`, `FILE_TOO_LARGE`,
    `WRONG_EXTENSION`, `INVALID_HEADER`, `NOT_DEADLOCK_DEMO`, `CORRUPTED_DEMO`,
    `NO_PLAYER_PAWNS`, `NO_POSITIONS`, `ENGINE_FAILURE`) с техническими
    деталями и логами.
- `src/app/api/parse/route.ts` — тонкий адаптер: multipart → engine → JSON.
  Большие файлы UI шлёт **чанками по 6 МБ** (`POST /api/parse/chunk` × N →
  finalize): ни один запрос не упирается в лимиты шлюза, а не-JSON ответы
  прокси показываются как читаемая ошибка `HTTP_<code>` вместо
  `NETWORK_ERROR / JSON.parse…`.
- `src/lib/mapCalibration.ts` — единственный модуль калибровки
  «мировые координаты → пиксели карты» (scale + offset, флип Y). Геометрия
  dl_midtown **измерена по реальным реплеям** (перцентили позиций по слоям Y):
  ромб с базами в `(0, ±10100)`, полуширина ≈ 8500, центр в нуле;
  Team 2 = AMBER (юг), Team 3 = SAPPHIRE (север). Предматчевая комната
  (`x ≈ -13400`) распознаётся и не попадает на карту.
- `src/lib/mapRenderer.ts` — схема карты рисуется процедурно в тех же
  координатах (контур, 4 линии, мид, базы с подписями), поэтому арт и точки
  физически не могут разъехаться. Ручная загрузка карты не нужна.
- `src/components/HeatmapCanvas.tsx` — три режима: **HEATMAP** (плотность),
  **ROUTES** (плавные маршруты) и **BOTH**. Маршруты сглаживаются сплайном
  Catmull-Rom по сэмплам 1 Гц; линия рвётся только на смерти/респауне
  (скачок > 3800 юнитов), ○ — старт отрезка, ● — последняя позиция,
  яркость растёт со временем, поэтому видно направление движения.

Фичи UI: тоглы игроков и команд, слайдер временного диапазона с гистограммой
активности, легенда плотности, тёмный HUD, статистика (длительность, tickrate,
позиций, игроков), сворачиваемые логи движка, режим трека одного игрока.
