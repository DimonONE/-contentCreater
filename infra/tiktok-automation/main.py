"""Внутренний HTTP API: доступен только в Docker-сети, каждый запрос — с Bearer-токеном."""
import logging
import os
import secrets
import shutil
import uuid
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Path, UploadFile
from pydantic import BaseModel, Field, ValidationError

from config import Config
from service import Automation, JobError
from pathlib import Path

ID = r"^[A-Za-z0-9_-]{1,128}$"  # идут в имена файлов и папок
AccountId = Annotated[str, Path(pattern=ID)]

class PublishJob(BaseModel):
    jobId: str
    accountId: str
    caption: str
    settings: dict | None = None
    mediaType: Literal["video", "photo"] = "photo"


def job_view(job: dict) -> dict:
    return {
        "jobId": job["job_id"],
        "status": job["status"],
        "externalId": job["external_id"],
        "url": job["url"],
        "publishedAt": job["published_at"],
        "errorCode": job["error_code"],
        "errorMessage": job["error_message"],
    }


def create_app(automation: Automation | None = None, token: str | None = None) -> FastAPI:
    token = token or Config.API_TOKEN
    if not token:
        raise RuntimeError("Не задан TIKTOK_AUTOMATION_TOKEN")
    os.umask(0o077)  # cookies и база — только владельцу
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    service = automation or Automation(
        Config.DATA_FOLDER, Config.LOGIN_TIMEOUT, Config.PUBLISH_TIMEOUT, Config.SESSION_CHECK_TIMEOUT
    )

    def check_token(authorization: Annotated[str, Header()] = "") -> None:
        if not secrets.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
            raise HTTPException(401, "unauthorized")

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        service.start()
        yield
        service.stop()

    app = FastAPI(lifespan=lifespan, dependencies=[Depends(check_token)], docs_url=None, redoc_url=None, openapi_url=None)

    def require_uploader() -> None:
        try:
            service.load_uploader()
        except JobError as e:
            raise HTTPException(503, {"errorCode": e.code, "errorMessage": str(e)}) from e

    @app.get("/health")
    def health() -> dict:
        try:
            service.load_uploader()
            return {"status": "ok", "uploader": True}
        except JobError as e:
            return {"status": "ok", "uploader": False, "message": str(e)}

    @app.get("/accounts/{account_id}/status")
    def account_status(account_id: AccountId) -> dict:
        a = service.store.get_account(account_id)
        return {"accountId": account_id, "status": a["status"], "error": a["error"], "updatedAt": a["updated_at"]}

    @app.post("/accounts/{account_id}/authorize", status_code=202)
    def authorize(account_id: AccountId) -> dict:
        require_uploader()
        return job_view(service.authorize(account_id))

    @app.post("/publish", status_code=202)
    def publish(
        job: Annotated[str, Form()],
        video: Annotated[UploadFile | None, File()] = None,
        images: Annotated[list[UploadFile] | None, File()] = None,
    ) -> dict:
        data = PublishJob.model_validate_json(job)

        existing = service.store.get(data.jobId)
        if existing:
            return job_view(existing)

        require_uploader()

        if data.mediaType == "video" and not video:
            raise HTTPException(status_code=400, detail="Video file is required")

        if data.mediaType == "photo" and not images:
            raise HTTPException(status_code=400, detail="At least one image is required")

        if data.mediaType == "video":
            media_path = service.video_path(data.jobId)
            media_path.parent.mkdir(parents=True, exist_ok=True)

            with media_path.open("wb") as f:
                shutil.copyfileobj(video.file, f, 1024 * 1024)

        else:
            media_path = service.photo_dir(data.jobId)
            media_path.mkdir(parents=True, exist_ok=True)

            for index, image in enumerate(images):
                extension = Path(image.filename or "image.jpg").suffix or ".jpg"
                target = media_path / f"{index}{extension}"

                with target.open("wb") as f:
                    shutil.copyfileobj(image.file, f, 1024 * 1024)

        payload = {
            "caption": data.caption,
            "settings": data.settings,
            "mediaType": data.mediaType,
        }

        created = service.store.create(
            data.jobId,
            "publish",
            data.accountId,
            payload,
        )

        if created:
            service.enqueue_publish(data.jobId, data.accountId)

        return job_view(service.store.get(data.jobId))

    @app.get("/jobs/{job_id}")
    def get_job(job_id: Annotated[str, Path(pattern=ID)]) -> dict:
        job = service.store.get(job_id)
        if not job:
            raise HTTPException(404, {"errorCode": "JOB_NOT_FOUND", "errorMessage": "Задание не найдено"})
        return job_view(job)

    return app
