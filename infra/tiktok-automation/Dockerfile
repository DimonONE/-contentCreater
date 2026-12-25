# Chrome + виртуальный дисплей + noVNC + FastAPI в одном контейнере: окно видно человеку при входе.
FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl tini xvfb x11vnc novnc websockify fluxbox fonts-liberation fonts-noto-color-emoji \
    && curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && apt-get install -y --no-install-recommends /tmp/chrome.deb \
    && rm -rf /tmp/chrome.deb /var/lib/apt/lists/* \
    && ln -sf vnc.html /usr/share/novnc/index.html
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py entrypoint.sh ./
# Каталог X-сокетов создаёт root; CRLF — если собирают с Windows.
RUN sed -i 's/\r$//' entrypoint.sh && chmod +x entrypoint.sh \
    && useradd --create-home --uid 1200 app \
    && mkdir -p /app/data /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix \
    && chown app:app /app/data && chmod 700 /app/data
USER app
ENV DISPLAY=:99 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 TIKTOK_DATA_DIR=/app/data
EXPOSE 8000 7900
ENTRYPOINT ["tini", "-g", "--", "./entrypoint.sh"]
