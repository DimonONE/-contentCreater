"""
Управление браузерными сессиями. На аккаунт — один поток и один браузер: вход и публикации
выполняются строго по очереди, браузер переиспользуется между заданиями.

Работа с самим TikTok — в tiktok_uploader.py (контракт описан в README.md).
"""
import importlib
import inspect
import json
import logging
import os
import re
import threading
import time
import uuid
import shutil

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from jobs import JobStore, now

log = logging.getLogger("tiktok-automation")

HOME_URL = "https://www.tiktok.com/"
LOGIN_URL = "https://www.tiktok.com/login"
CHECK_PROFILE = "Прежде чем повторять, проверьте профиль TikTok: ролик мог уже выйти"


class JobError(Exception):
    """Ошибка до начала загрузки: ролик точно не опубликован."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def load_uploader_class():
    try:
        module = importlib.import_module("tiktok_uploader")
    except Exception as e:  # ошибка импорта в пользовательском файле не должна ронять сервис
        raise JobError("UPLOADER_UNAVAILABLE", f"tiktok_uploader.py не загрузился: {e}") from e
    cls = getattr(module, "TikTokUploader", None)
    if cls is None:
        raise JobError("UPLOADER_UNAVAILABLE", "В tiktok_uploader.py нет класса TikTokUploader — файл ещё не заполнен")
    return cls


def parse_result(result) -> dict | None:
    """ID и ссылка опубликованного ролика; None — подтверждения нет."""
    if not isinstance(result, dict):
        return None
    external_id, url = str(result.get("externalId") or ""), str(result.get("url") or "")
    if not re.fullmatch(r"\d+", external_id):
        return None
    if not re.fullmatch(rf"https://(www|m)\.tiktok\.com/\S*{external_id}\S*", url):
        return None
    return {"external_id": external_id, "url": url, "published_at": str(result.get("publishedAt") or now())}


class Session:
    def __init__(self, account_id: str):
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix=f"tiktok-{account_id[:12]}")
        self.uploader = None


class Automation:
    def __init__(self, data_dir: str, login_timeout: int, publish_timeout: int, check_timeout: float, uploader_loader=load_uploader_class):
        self.data_dir = Path(data_dir)
        self.incoming = self.data_dir / "incoming"
        self.incoming.mkdir(parents=True, exist_ok=True)
        self.store = JobStore(str(self.data_dir / "jobs.sqlite3"))
        self.login_timeout = login_timeout
        self.publish_timeout = publish_timeout
        self.check_timeout = check_timeout
        self.load_uploader = uploader_loader
        self._sessions: dict[str, Session] = {}
        self._lock = threading.Lock()
        self._stopping = False

    # ── Запуск и остановка ──────────────────────────────────────────────

    def start(self) -> None:
        """Восстановление после перезапуска. Начатую загрузку повторно не запускаем никогда."""

        for acc in self.store.accounts():
            if acc["status"] in ("authorizing", "publishing"):
                saved = self.cookies_file(acc["account_id"]).exists()
                self.store.set_account(
                    acc["account_id"],
                    "authorized" if saved else "not_authorized",
                )

        keep = set()

        for job in self.store.unfinished():
            job_id = job["job_id"]

            if job["kind"] == "authorize":
                self._fail(
                    job,
                    "INTERRUPTED",
                    "Сервис перезапустился во время входа — начните вход заново",
                )
                continue

            if job["upload_started"]:
                self._unknown(
                    job,
                    "INTERRUPTED",
                    "Сервис перезапустился во время публикации",
                )
                continue

            payload = job.get("payload") or {}
            if isinstance(payload, str):
                payload = json.loads(payload)

            media_type = payload.get("mediaType", "video")

            if media_type == "photo":
                media_path = self.photo_dir(job_id)

                if not media_path.is_dir() or not any(media_path.iterdir()):
                    self._fail(
                        job,
                        "MEDIA_LOST",
                        "Файлы изображений не сохранились — отправьте публикацию ещё раз",
                    )
                    continue

                keep.add(media_path)

            else:
                media_path = self.video_path(job_id)

                if not media_path.exists():
                    self._fail(
                        job,
                        "VIDEO_LOST",
                        "Файл видео не сохранился — отправьте публикацию ещё раз",
                    )
                    continue

                keep.add(media_path)

            log.info(
                "задание возвращено в очередь после перезапуска jobId=%s accountId=%s",
                job_id,
                job["account_id"],
            )

            self.enqueue_publish(job_id, job["account_id"])

        # Удаляем только файлы, не принадлежащие восстанавливаемым заданиям.
        for f in self.incoming.iterdir():
            if f not in keep:
                if f.is_dir():
                    shutil.rmtree(f, ignore_errors=True)
                else:
                    f.unlink(missing_ok=True)

    def stop(self) -> None:
        self._stopping = True
        with self._lock:
            sessions = list(self._sessions.values())
        # Закрытие браузера прерывает текущую операцию; её статус допишет поток аккаунта.
        for s in sessions:
            self._close_browser(s)
        for s in sessions:
            s.executor.shutdown(wait=True, cancel_futures=True)
            self._close_browser(s)
        self.store.close()

    # ── Постановка заданий ──────────────────────────────────────────────

    def video_path(self, job_id: str) -> Path:
        return self.incoming / f"{job_id}.mp4"

    def photo_dir(self, job_id: str) -> Path:
        return self.incoming / job_id

    def cookies_file(self, account_id: str) -> Path:
        return self.data_dir / "accounts" / account_id / "tiktok_cookies.json"

    def enqueue_publish(self, job_id: str, account_id: str) -> None:
        self._session(account_id).executor.submit(self._guard, self._publish, job_id)

    def authorize(self, account_id: str) -> dict:
        self.load_uploader()
        with self._lock:
            active = self.store.active_authorize(account_id)
            if active:
                return active
            job_id = f"auth-{uuid.uuid4()}"
            self.store.create(job_id, "authorize", account_id)
        self._session(account_id).executor.submit(self._guard, self._authorize, job_id)
        return self.store.get(job_id)

    def _session(self, account_id: str) -> Session:
        with self._lock:
            return self._sessions.setdefault(account_id, Session(account_id))

    def _guard(self, fn, job_id: str) -> None:
        """Последний рубеж: задание не должно зависнуть в processing из-за ошибки сервиса."""
        job = self.store.get(job_id)
        if self._stopping:
            return  # не начинали — после перезапуска продолжит start()
        try:
            fn(job)
        except Exception as e:
            log.exception("внутренняя ошибка jobId=%s accountId=%s", job_id, job["account_id"])
            current = self.store.get(job_id)
            if current["status"] in ("queued", "processing"):
                (self._unknown if current["upload_started"] else self._fail)(current, "INTERNAL", str(e))
            self.store.set_account(job["account_id"], "error", str(e))

    # ── Операции (выполняются в потоке аккаунта) ────────────────────────

    def _authorize(self, job: dict) -> None:
        account_id = job["account_id"]
        self.store.update(job["job_id"], status="processing")
        self.store.set_account(account_id, "authorizing")
        session = self._session(account_id)
        try:
            if not self._restore(session, account_id):
                log.info("ожидаю ручной вход accountId=%s jobId=%s", account_id, job["job_id"])
                session.uploader.driver.get(LOGIN_URL)
                if not session.uploader._wait_for_login(self.login_timeout):
                    raise JobError("LOGIN_TIMEOUT", "Вход в TikTok не выполнен за отведённое время")
            session.uploader._save_cookies()
            if not self.cookies_file(account_id).exists():
                raise JobError("COOKIES_NOT_SAVED", "Вход выполнен, но cookies не сохранились")
        except Exception as e:
            code = e.code if isinstance(e, JobError) else "BROWSER_ERROR"
            self._fail(job, code, self._short(e))
            self.store.set_account(account_id, "not_authorized" if code == "LOGIN_TIMEOUT" else "error", self._short(e))
            self._close_browser(session)
            return
        self.store.update(job["job_id"], status="completed")
        self.store.set_account(account_id, "authorized")
        log.info("вход сохранён accountId=%s jobId=%s", account_id, job["job_id"])

    def _publish(self, job: dict) -> None:
        job_id, account_id = job["job_id"], job["account_id"]
        payload = json.loads(job["payload"])
        session = self._session(account_id)
        self.store.update(job_id, status="processing")
        self.store.set_account(account_id, "publishing")
        video = self.video_path(job_id)
        try:
            kwargs = self._upload_kwargs(payload.get("settings"))
            if not self._restore(session, account_id):
                self._fail(job, "NOT_AUTHORIZED", "Сессия TikTok потеряна — войдите заново: «Аккаунты» → «Войти через Chrome»")
                self.store.set_account(account_id, "not_authorized")
                return
        except Exception as e:
            self._fail(job, e.code if isinstance(e, JobError) else "BROWSER_ERROR", self._short(e))
            self.store.set_account(account_id, "error", self._short(e))
            if not isinstance(e, JobError):
                self._close_browser(session)
            return
        finally:
            if self.store.get(job_id)["status"] != "processing":
                video = self.video_path(job_id)
                video.unlink(missing_ok=True)

                photo_dir = self.photo_dir(job_id)

                if photo_dir.exists():
                    shutil.rmtree(photo_dir, ignore_errors=True)

        # С этого момента Post мог быть нажат: без подтверждения — только «неизвестно», не повтор.
        self.store.update(job_id, upload_started=1)
        log.info("начинаю публикацию jobId=%s accountId=%s", job_id, account_id)
        timed_out = threading.Event()

        def abort() -> None:
            timed_out.set()
            self._close_browser(session)

        watchdog = threading.Timer(self.publish_timeout, abort)
        watchdog.daemon = True
        watchdog.start()
        account_error = None
        try:
            media_type = payload.get("mediaType", "video")

            if media_type == "photo":
                photo_dir = self.photo_dir(job_id)

                images = sorted(
                    path for path in photo_dir.iterdir()
                    if path.is_file()
                )

                if not images:
                    raise JobError("PHOTO_FILES_MISSING", "Файлы изображений не найдены")

                result = session.uploader.upload_photo(
                    [str(path) for path in images],
                    payload["caption"],
                    **kwargs,
                )

            else:
                video = self.video_path(job_id)

                if not video.exists():
                    raise JobError("VIDEO_FILE_MISSING", "Видео не найдено")

                result = session.uploader.upload_video(
                    str(video),
                    payload["caption"],
                    **kwargs,
                )

            done = parse_result(result)
            if done:
                self.store.update(job_id, status="completed", **done)
                log.info("опубликовано jobId=%s accountId=%s externalId=%s", job_id, account_id, done["external_id"])
                self._try(session.uploader._save_cookies)
            elif result is False:
                self._fail(job, "UPLOAD_FAILED", f"Загрузчик сообщил об ошибке. {CHECK_PROFILE}")
            else:
                self._unknown(job, "NOT_CONFIRMED", "TikTok не подтвердил публикацию")
        except Exception as e:
            account_error = "Превышено время публикации" if timed_out.is_set() else self._short(e)
            self._unknown(job, "TIMEOUT" if timed_out.is_set() else "BROWSER_ERROR", account_error)
            self._close_browser(session)  # следующее задание поднимет чистый браузер
        finally:
            watchdog.cancel()
            video = self.video_path(job_id)
            video.unlink(missing_ok=True)

            photo_dir = self.photo_dir(job_id)

            if photo_dir.exists():
                shutil.rmtree(photo_dir, ignore_errors=True)
            # Cookies на месте: сессию перепроверит следующее задание.
            self.store.set_account(account_id, "authorized", account_error)

    def _upload_kwargs(self, settings: dict | None) -> dict:
        """Настройки из панели нельзя молча терять: приватный ролик вышел бы для всех."""
        params = inspect.signature(self.load_uploader().upload_video).parameters
        if "settings" in params or any(p.kind is p.VAR_KEYWORD for p in params.values()):
            return {"settings": settings}
        if settings and settings.get("privacyLevel") != "PUBLIC_TO_EVERYONE":
            raise JobError(
                "SETTINGS_UNSUPPORTED",
                "Загрузчик не умеет выставлять выбранную видимость — ролик не отправлен. Добавьте параметр settings в upload_video()",
            )
        return {}

    # ── Браузер ─────────────────────────────────────────────────────────

    def _restore(self, session: Session, account_id: str) -> bool:
        """Живой браузер с проверенным входом. False — нужен ручной вход."""
        if session.uploader is not None:
            try:
                session.uploader.driver.get(HOME_URL)
                if self._logged_in(session.uploader):
                    return True
            except Exception:
                log.warning("браузер не отвечает, перезапускаю accountId=%s", account_id)
                self._close_browser(session)
        if session.uploader is None:
            log.info("запускаю браузер accountId=%s", account_id)
            uploader = self.load_uploader()()
            cookies = self.cookies_file(account_id)
            cookies.parent.mkdir(parents=True, exist_ok=True)
            uploader.cookies_file = str(cookies)
            session.uploader = uploader
            if not uploader._setup_driver():
                self._close_browser(session)
                raise JobError("BROWSER_ERROR", "Chrome не запустился — смотрите логи tiktok-automation")
            uploader.driver.get(HOME_URL)
        loaded = bool(session.uploader._load_cookies())
        if loaded:
            session.uploader.driver.refresh()
        ok = loaded and self._logged_in(session.uploader)
        log.info("восстановление сессии accountId=%s cookies=%s вход=%s", account_id, loaded, ok)
        return ok

    def _logged_in(self, uploader) -> bool:
        deadline = time.monotonic() + self.check_timeout
        while True:
            if uploader._is_logged_in():
                return True
            if time.monotonic() >= deadline:
                uploader.driver.current_url  # мёртвый браузер — это ошибка, а не «не авторизован»
                return False
            time.sleep(min(1.0, self.check_timeout / 5))

    def _close_browser(self, session: Session) -> None:
        uploader, session.uploader = session.uploader, None
        if uploader is not None:
            self._try(uploader.close)

    # ── Мелочи ──────────────────────────────────────────────────────────

    def _fail(self, job: dict, code: str, message: str) -> None:
        log.error("ошибка %s jobId=%s accountId=%s: %s", code, job["job_id"], job["account_id"], message)
        self.store.update(job["job_id"], status="failed", error_code=code, error_message=message)

    def _unknown(self, job: dict, code: str, message: str) -> None:
        log.error("результат неизвестен %s jobId=%s accountId=%s: %s", code, job["job_id"], job["account_id"], message)
        self.store.update(job["job_id"], status="unknown", error_code=code, error_message=f"{message}. {CHECK_PROFILE}")

    @staticmethod
    def _short(e: Exception) -> str:
        return (str(e).strip().splitlines() or [type(e).__name__])[0][:300]

    @staticmethod
    def _try(fn) -> None:
        try:
            fn()
        except Exception as e:
            log.warning("%s: %s", getattr(fn, "__name__", "call"), e)
