"""Сценарии ТЗ 14 на поддельном загрузчике: без Chrome и TikTok."""
import json
import sys
import threading
import time
import types
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parents[1]))
from main import create_app  # noqa: E402
from service import Automation, load_uploader_class, parse_result  # noqa: E402

AUTH = {"Authorization": "Bearer t"}
OK = {"externalId": "123", "url": "https://www.tiktok.com/@u/video/123"}


class FakeDriver:
    alive = True
    current = ""

    def get(self, url):
        self._check()
        self.current = url

    def refresh(self):
        self._check()

    @property
    def current_url(self):
        self._check()
        return self.current

    def _check(self):
        if not self.alive:
            raise RuntimeError("chrome not reachable")


def make_uploader(**opts):
    """Класс с методами исходного tiktok_uploader.py."""

    class Fake:
        started, uploads, active, overlap = [], [], 0, False
        login_ok, session_valid, result, hang = True, True, OK, None

        def __init__(self):
            self.driver, self.cookies_file, self.logged = None, None, False

        def _setup_driver(self):
            self.driver = FakeDriver()
            Fake.started.append(self)
            return True

        def _is_logged_in(self):
            return self.logged

        def _wait_for_login(self, timeout=30):
            self.logged = Fake.login_ok
            return self.logged

        def _save_cookies(self):
            Path(self.cookies_file).write_text("[]")

        def _load_cookies(self):
            exists = Path(self.cookies_file).exists()
            self.logged = exists and Fake.session_valid
            return exists

        def upload_video(self, video_path, caption):
            Fake.overlap |= Fake.active > 0
            Fake.active += 1
            try:
                assert Path(video_path).read_bytes() == b"video"
                Fake.uploads.append(caption)
                if Fake.hang:
                    Fake.hang(self)
                time.sleep(0.05)
                if isinstance(Fake.result, Exception):
                    raise Fake.result
                return Fake.result
            finally:
                Fake.active -= 1

        def close(self):
            if self.driver:
                self.driver.alive = False

    for k, v in opts.items():
        setattr(Fake, k, v)
    return Fake


def client(tmp_path, fake, publish_timeout=5):
    service = Automation(str(tmp_path), 1, publish_timeout, 0.05, (lambda: fake) if fake else load_uploader_class)
    return TestClient(create_app(service, "t"), headers=AUTH)


def publish(c, job_id="j1", settings=None, account="acc", caption="подпись #тег"):
    body = {"jobId": job_id, "accountId": account, "caption": caption, "settings": settings}
    return c.post("/publish", data={"job": json.dumps(body)}, files={"video": ("v.mp4", b"video", "video/mp4")})


def wait(c, job_id="j1"):
    for _ in range(200):
        j = c.get(f"/jobs/{job_id}").json()
        if j["status"] not in ("queued", "processing"):
            return j
        time.sleep(0.02)
    raise AssertionError("задание зависло")


def login(c, account="acc"):
    op = c.post(f"/accounts/{account}/authorize").json()
    return wait(c, op["jobId"])


def status(c, account="acc"):
    return c.get(f"/accounts/{account}/status").json()["status"]


def test_token_required(tmp_path):
    with client(tmp_path, make_uploader()) as c:
        for h in ({"Authorization": ""}, {"Authorization": "Bearer wrong"}):
            assert c.get("/health", headers=h).status_code == 401
            assert c.post("/accounts/acc/authorize", headers=h).status_code == 401


def test_empty_uploader_does_not_break_service(tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "tiktok_uploader", types.ModuleType("tiktok_uploader"))
    with client(tmp_path, None) as c:
        assert c.get("/health").json()["uploader"] is False
        r = publish(c)
        assert r.status_code == 503 and "ещё не заполнен" in r.json()["detail"]["errorMessage"]
        assert c.post("/accounts/acc/authorize").status_code == 503


def test_login_restart_publish(tmp_path):
    with client(tmp_path, make_uploader()) as c:
        assert status(c) == "not_authorized"
        assert login(c)["status"] == "completed"
        assert status(c) == "authorized"
        assert (tmp_path / "accounts/acc/tiktok_cookies.json").exists()
    fake = make_uploader(login_ok=False)  # после перезапуска ручного входа нет
    with client(tmp_path, fake) as c:
        assert status(c) == "authorized"
        assert publish(c).status_code == 202
        j = wait(c)
        assert (j["status"], j["externalId"], j["url"]) == ("completed", "123", OK["url"])
        assert j["publishedAt"] and fake.uploads == ["подпись #тег"]
        publish(c, "j2"), wait(c, "j2")
        assert len(fake.started) == 1  # браузер переиспользован
    assert not list((tmp_path / "incoming").iterdir())


def test_login_timeout(tmp_path):
    with client(tmp_path, make_uploader(login_ok=False)) as c:
        assert login(c)["errorCode"] == "LOGIN_TIMEOUT"
        assert status(c) == "not_authorized"


def test_lost_session_does_not_publish(tmp_path):
    fake = make_uploader(session_valid=False)
    with client(tmp_path, fake) as c:
        publish(c)
        j = wait(c)
        assert (j["status"], j["errorCode"]) == ("failed", "NOT_AUTHORIZED")
        assert fake.uploads == [] and status(c) == "not_authorized"


def test_same_job_id_publishes_once(tmp_path):
    fake = make_uploader()
    with client(tmp_path, fake) as c:
        login(c)
        threads = [threading.Thread(target=publish, args=(c,)) for _ in range(5)]
        [t.start() for t in threads], [t.join() for t in threads]
        wait(c)
        assert publish(c).json()["status"] == "completed"
        assert len(fake.uploads) == 1


def test_jobs_of_one_account_do_not_overlap(tmp_path):
    fake = make_uploader()
    with client(tmp_path, fake) as c:
        login(c)
        for i in range(4):
            publish(c, f"q{i}", caption=str(i))
        for i in range(4):
            wait(c, f"q{i}")
        assert fake.uploads == ["0", "1", "2", "3"] and not fake.overlap


@pytest.mark.parametrize(
    "result,expected",
    [
        (True, "unknown"),  # «нажали Post» — ещё не успех
        (None, "unknown"),
        ({"externalId": "", "url": ""}, "unknown"),
        ({"externalId": "5", "url": "https://evil.example/5"}, "unknown"),
        (RuntimeError("chrome not reachable"), "unknown"),
        (False, "failed"),
    ],
)
def test_no_fake_success(tmp_path, result, expected):
    with client(tmp_path, make_uploader(result=result)) as c:
        login(c)
        publish(c)
        j = wait(c)
        assert j["status"] == expected and j["externalId"] is None
        assert "проверьте профиль" in j["errorMessage"]


def test_dead_browser_is_restarted(tmp_path):
    fake = make_uploader()
    with client(tmp_path, fake) as c:
        login(c)
        fake.started[0].driver.alive = False
        publish(c)
        assert wait(c)["status"] == "completed" and len(fake.started) == 2


def test_hung_upload_is_aborted(tmp_path):
    def hang(up):
        while up.driver.alive:
            time.sleep(0.01)
        raise RuntimeError("closed")

    with client(tmp_path, make_uploader(hang=hang), publish_timeout=0.2) as c:
        login(c)
        publish(c)
        assert (wait(c)["status"], c.get("/jobs/j1").json()["errorCode"]) == ("unknown", "TIMEOUT")


def test_privacy_is_never_dropped_silently(tmp_path):
    fake = make_uploader()
    with client(tmp_path, fake) as c:
        login(c)
        publish(c, settings={"privacyLevel": "SELF_ONLY"})
        assert wait(c)["errorCode"] == "SETTINGS_UNSUPPORTED" and fake.uploads == []
        got = []
        base = fake.upload_video
        fake.upload_video = lambda self, video_path, caption, settings=None: (got.append(settings), base(self, video_path, caption))[1]
        publish(c, "j2", settings={"privacyLevel": "SELF_ONLY"})
        assert wait(c, "j2")["status"] == "completed" and got == [{"privacyLevel": "SELF_ONLY"}]


def test_recovery_after_crash(tmp_path):
    crashed = Automation(str(tmp_path), 1, 5, 0.05, lambda: None)
    for job_id, started in (("started", 1), ("waiting", 0), ("lost", 0)):
        crashed.store.create(job_id, "publish", "acc", {"caption": job_id, "settings": None})
        crashed.store.update(job_id, status="processing", upload_started=started)
        if job_id != "lost":
            crashed.video_path(job_id).write_bytes(b"video")
    crashed.store.close()
    (tmp_path / "accounts/acc").mkdir(parents=True)
    (tmp_path / "accounts/acc/tiktok_cookies.json").write_text("[]")
    fake = make_uploader()
    with client(tmp_path, fake) as c:
        assert wait(c, "started")["status"] == "unknown"
        assert wait(c, "waiting")["status"] == "completed"
        assert wait(c, "lost")["errorCode"] == "VIDEO_LOST"
        assert fake.uploads == ["waiting"]


def test_bad_ids_rejected(tmp_path):
    with client(tmp_path, make_uploader()) as c:
        assert publish(c, "../x").status_code == 422
        assert publish(c, account="a/b").status_code == 422
        assert c.get("/jobs/nope").status_code == 404


def test_parse_result():
    assert parse_result(OK)["external_id"] == "123"
    assert parse_result({"externalId": "9", "url": OK["url"]}) is None
