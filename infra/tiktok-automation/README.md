# tiktok-automation

Публикует ролики TikTok через Chrome. Вход выполняет человек в окне noVNC, cookies хранятся в томе `tiktok_sessions`.

`панель → API → RabbitMQ → worker-publish → HTTP → этот сервис → Chrome`

Воркер передаёт видео и сразу освобождается, результат каждые 30 секунд узнаёт `publish.poll`.

## Что должно быть в `tiktok_uploader.py`

Если файл не импортируется или в нём нет класса, сервис работает, но вход и публикация отвечают
`UPLOADER_UNAVAILABLE`. Зависимости файла добавьте в `requirements.txt`. Доступен `from config import Config` (`Config.DATA_FOLDER`).

```python
class TikTokUploader:
    def __init__(self):            # без аргументов
        self.driver = None         # Selenium WebDriver
        self.cookies_file = None   # путь подставит сервис: своя папка у каждого аккаунта

    def _setup_driver(self) -> bool: ...              # запустить Chrome и заполнить self.driver
    def _is_logged_in(self) -> bool: ...              # проверить текущую страницу, никуда не переходя
    def _wait_for_login(self, timeout: int) -> bool: ...  # ждать, пока человек войдёт
    def _save_cookies(self) -> None: ...              # записать self.cookies_file
    def _load_cookies(self) -> bool: ...              # add_cookie из self.cookies_file; False — файла нет
    def upload_video(self, video_path, caption, settings=None): ...
    def close(self) -> None: ...                      # driver.quit(); вызывается и из другого потока
```

Chrome запускайте **без headless** — иначе окна не будет в noVNC. Контейнер работает не от root.
Открытие страниц входа и TikTok, обновление страницы после cookies и повторный запуск упавшего браузера делает сервис,
поэтому `upload_video()` не должен входить в аккаунт сам.

### Что возвращает `upload_video()`

| Возврат | Статус задания |
|---|---|
| `{"externalId": "7123…", "url": "https://www.tiktok.com/@user/video/7123…"}` | `completed` |
| `False` | `failed` |
| `True`, `None`, неполный словарь, исключение | `unknown` — опубликовано или нет, неизвестно |

Нажатие Post — ещё не успех. ID и ссылку берите у нового ролика, а не у первого попавшегося на странице.

### `settings`

`None` (кнопка проверки) или выбор из панели: `privacyLevel` (`PUBLIC_TO_EVERYONE`, `MUTUAL_FOLLOW_FRIENDS`,
`FOLLOWER_OF_CREATOR`, `SELF_ONLY`), `allowComment`, `allowDuet`, `allowStitch`, `brandOrganic`, `brandedContent`.
Если параметра `settings` у метода нет, а видимость выбрана не «Все», сервис не отправит ролик (`SETTINGS_UNSUPPORTED`):
иначе приватный ролик увидели бы все.

## Запуск

В `.env` в корне проекта:

```
TIKTOK_AUTOMATION_TOKEN=   # openssl rand -hex 32
TIKTOK_VNC_PASSWORD=       # учитываются первые 8 символов
TIKTOK_PUBLISHER=api       # browser — все ролики TikTok через Chrome
```

```bash
docker compose -f infra/docker-compose.yml --profile tiktok-browser up -d --build api web worker-publish tiktok-automation
```

После правки `tiktok_uploader.py` достаточно пересобрать `tiktok-automation`.

## Вход и повторный вход

1. На своём компьютере: `ssh -L 7900:127.0.0.1:7900 ubuntu@SERVER_IP`, затем открыть `http://localhost:7900`.
2. Панель → «Аккаунты» → «Войти через Chrome».
3. Войти в TikTok в окне Chrome (15 минут). Статус сменится на «вход выполнен».

Если сессия потеряна, публикация не начнётся, а в карточке будет просьба войти заново — шаги те же.

## API

Все запросы — с `Authorization: Bearer $TIKTOK_AUTOMATION_TOKEN`, порт наружу не открыт.

| Запрос | Назначение |
|---|---|
| `GET /health` | состояние; `uploader: false` — `tiktok_uploader.py` пуст или не импортируется |
| `GET /accounts/{id}/status` | `authorized`, `not_authorized`, `authorizing`, `publishing`, `error` |
| `POST /accounts/{id}/authorize` | начать вход, возвращает задание |
| `POST /publish` | multipart: `job` (JSON: `jobId`, `accountId`, `caption`, `settings`) и `video` |
| `GET /jobs/{id}` | `queued`, `processing`, `completed`, `failed`, `unknown` |

`jobId` — ключ идемпотентности: повтор запроса вернёт прежнее задание. После перезапуска не начатые публикации
продолжатся, а начатые получат `unknown` и повторно не запустятся.

## Диагностика

```bash
docker compose -f infra/docker-compose.yml --profile tiktok-browser logs --tail 100 tiktok-automation
```

| Код | Что делать |
|---|---|
| `UPLOADER_UNAVAILABLE` | заполнить `tiktok_uploader.py` или исправить ошибку импорта |
| `NOT_AUTHORIZED`, `LOGIN_TIMEOUT` | войти заново |
| `BROWSER_ERROR` | Chrome не запустился или упал: логи, память сервера |
| `NOT_CONFIRMED`, `TIMEOUT`, `INTERRUPTED` | проверить профиль TikTok и только потом повторять |

Тесты: `pip install -r requirements.txt pytest httpx && pytest -q tests`.
