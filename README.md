<div align="center">

# ⚡ NyxTun

**Ультрабыстрый, лёгкий и приватный VPN-клиент для Windows, Android и iOS на базе Rust (Tauri v2) + `sing-box`**

[![Release](https://img.shields.io/github/v/release/thevampvs/NyxTun?style=for-the-badge&color=22d3ee&label=Download)](https://github.com/thevampvs/NyxTun/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Android%20%7C%20iOS-0ea5e9?style=for-the-badge)](https://github.com/thevampvs/NyxTun/releases)
[![Core](https://img.shields.io/badge/Core-sing--box%201.14+-818cf8?style=for-the-badge)](https://github.com/SagerNet/sing-box)
[![Telemetry](https://img.shields.io/badge/Telemetry-ZERO-10b981?style=for-the-badge)](#приватность-и-безопасность)

</div>

---

## Почему NyxTun, а не громоздкие аналоги?

Большинство популярных VPN-клиентов написаны на Electron или тяжёлых фреймворках — они едят по **300–500 МБ ОЗУ** в простое, долго запускаются и тормозят на больших подписках.

**NyxTun** создан на **Rust + Tauri v2 + WebView2** с виртуализацией списка серверов:
- **Мгновенный старт и минимальный вес** — без встроенного Chromium.
- **1000+ серверов без лагов** — виртуализированный список (`@tanstack/react-virtual`) и мгновенный поиск в памяти.
- **Переключение серверов без перезапуска ядра** — через локальный Clash API со случайным токеном при каждом запуске.
- **Быстрый батч-пинг** — параллельная проверка задержки пулом до 10 потоков, не вешает сеть и интерфейс.

<div align="center">
  <img src="assets/preview.png" alt="NyxTun Interface & RAM Benchmark (7.5 MB)" width="100%" />
  <p><i>NyxTun в активном режиме TUN (622 сервера) — 7,5 МБ ОЗУ и 0% ЦП в Диспетчере задач</i></p>
</div>

---

## Основные возможности

- **Два режима работы:**
  - **System Proxy** — работает мгновенно и без прав администратора.
  - **TUN (Wintun)** — полный перехват трафика системы со `strict_route` (Kill Switch) и автоматическим запросом прав администратора при включении.
- **Раздельное туннелирование (Split Tunneling по программам):**
  - Режимы: *Все программы*, *Только выбранные* или *Кроме выбранных*.
  - Удобный выбор запущенных `.exe` процессов Windows прямо из интерфейса (`discord.exe`, `chrome.exe`, `telegram.exe` и др.).
- **Гибкая маршрутизация:**
  - Обход локальной сети (LAN) и российских доменов (`.ru`, `.su`, `.рф`) в один клик.
  - Списки своих доменов напрямую и через VPN.
- **Поддержка всех современных протоколов:**
  - `VLESS` (включая **Reality**: `pbk`, `sid`, `fp`, `flow`, `sni`, `tcp / ws / grpc / httpupgrade`)
  - `VMess`, `Trojan`, `Shadowsocks (ss://)`, `Hysteria2 (hy2://)`
  - Подписки в Base64 и plain-text с отображением остатка трафика и даты истечения (`subscription-userinfo`).
- **Избранное, системный трей и диплинки:**
  - Звёздочки для избранных серверов и фильтр по подпискам.
  - Сворачивание в трей при активном подключении, быстрое переключение 5 последних серверов из трея.
  - Поддержка ссылок `nyxtun://import?url=...` и `nyxtun://import?key=...`.

---

## Приватность и безопасность

- **Zero Telemetry:** приложение не отправляет никаких аналитических или телеметрических запросов — только скачивание вашей подписки и проверка задержки.
- **Защита от DNS-утечек:** весь DNS в туннеле идёт через DoH (`1.1.1.1` / `8.8.8.8` / `9.9.9.9`) с `hijack-dns`.
- **Никаких секретов в логах:** UUID, пароли и приватные ключи не логируются и не передаются в UI.

---

## Установка

Со страницы [Releases](https://github.com/thevampvs/NyxTun/releases/latest) скачайте сборку под вашу платформу:
- **Windows (x64):** `NyxTun_x.x.x_x64-setup.exe`
- **Android (ARM64):** `NyxTun_x.x.x_android_arm64.apk` (встроенный нативный `VpnService` + `sing-box` + раздельное туннелирование приложений)
- **iOS (iPhone):** `NyxTun_x.x.x_ios_unsigned.ipa` (для установки через Sideloadly / Feather / ESign / TrollStore или подписи сертификатом Apple Developer с `NetworkExtension`)

---

## Сборка из исходников (для разработчиков)

```powershell
npm install
npm run tauri build
```
