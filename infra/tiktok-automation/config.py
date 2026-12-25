"""Настройки сервиса. Все значения — из переменных окружения."""
import os


class Config:
    # Общий каталог данных (том tiktok_sessions). Cookies каждого аккаунта лежат в своей подпапке.
    DATA_FOLDER = os.environ.get("TIKTOK_DATA_DIR", "/app/data")
    API_TOKEN = os.environ.get("TIKTOK_AUTOMATION_TOKEN", "")
    # Сколько ждать ручного входа и одной публикации, секунды.
    LOGIN_TIMEOUT = int(os.environ.get("TIKTOK_LOGIN_TIMEOUT", "900"))
    PUBLISH_TIMEOUT = int(os.environ.get("TIKTOK_PUBLISH_TIMEOUT", "900"))
    # Сколько ждать, пока страница покажет, что вход выполнен, секунды.
    SESSION_CHECK_TIMEOUT = float(os.environ.get("TIKTOK_SESSION_CHECK_TIMEOUT", "15"))
