# NodexPro — установка независимого scanner worker (Ubuntu 24.04)

Покупку VPS, apply миграций, push и activation **не выполнять** без согласования.

## Что это

Отдельный хост `nx_document_scanner`:

- `clamd` только через Unix socket `/run/clamav/clamd.ctl`
- Node `scanner-worker` без `service_role`, JWT secret и postgres
- API выдаёт короткий signed GET на **один** claimed-файл
- Документы не пишутся на диск VPS (только RAM/`PrivateTmp`, затем удаление)

## Стоимость OVH (декабрь 2026)

| План | RAM | Без обязательств | 12 месяцев |
|---|---|---|---|
| VPS-2 2027 | 8 GB / 4 vCPU / 75 GB NVMe | **€8.49 / ≈ $9.10** | €7.21 |

Годовой контракт **не обязателен**. EU datacenter (Gravelines / Strasbourg / Frankfurt), не Canada Local Zone, не APAC. Для израильского юрлица EU VAT обычно 0% (экспорт) — проверить корзину.

Регион обработки: файлы скачиваются из Supabase Storage на OVH EU на время скана, затем удаляются из памяти. Метаданные остаются в Supabase.

## Порядок production (после согласования)

1. Apply миграции **297 → 298 → 299** в каноническом `Zentax/supabase/migrations`.
2. На Render API задать `SCANNER_WORKER_TOKEN` (длинный случайный секрет). **Не** копировать `SUPABASE_SERVICE_ROLE_KEY` на VPS.
3. Купить OVH VPS-2 8 GB, Ubuntu 24.04 LTS x86_64, EU.
4. Создать пользователя `nxadmin` с SSH-ключом. Root/password login запрещены пакетом.
5. Скопировать каталог `deploy/nx-document-scanner` на VPS и выполнить `sudo bash install.sh`.
6. Собрать API: `npm run build` в `apps/api`. Скопировать на VPS в `/opt/nx-document-scanner`: `dist/`, `package.json`, `package-lock.json`. На VPS: `npm ci --omit=dev`.
7. Заполнить `/etc/nx-document-scanner.env`: `SCANNER_API_BASE_URL=https://<api>`, тот же `SCANNER_WORKER_TOKEN`.
8. `systemctl start nx-document-scanner` и `systemctl status nx-document-scanner clamav-daemon clamav-freshclam`.
9. На Owner → System health должна появиться строка Document scanner (heartbeat). Heartbeat **не** является clean verdict.
10. Isolated EICAR. Затем отдельное согласование `CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED=true`.

Gate остаётся выключенным, пока heartbeat не fresh, clamd не ready и сигнатуры не новее 36 часов.

## Безопасность Storage

Отдельная DB role `nx_document_scanner` — NOLOGIN, без BYPASSRLS, не выдана `authenticator`. Её нельзя безопасно посадить на VPS: PostgREST/Storage требуют JWT, а JWT secret равен риску `service_role`. Поэтому VPS ходит только в API gateway.

## Очистка и backup VPS

- Worker держит файл в RAM, не на диске.
- `MemorySwapMax=0`, core dumps выключены, логи без содержимого файлов.
- Weekly backup OVH копирует образ ОС и сигнатуры. Не кладите клиентские файлы в `/opt`. Если tmp когда-то остался — `/run` очищается при reboot; `install.sh` пересоздаёт tmpdirs.
- После crash: `systemctl restart nx-document-scanner clamav-daemon`. Незавершённые jobs остаются `scanning` и забираются по lease.

Live ClamAV/EICAR на этом шаге: **NOT RUN**.
