"""
PixelVault - Storage Server
---------------------------
Images (optimized into thumb / medium / large, original discarded):
  POST   /upload?user_id=…            → compress + store → metadata
  GET    /image?image_id=…&variant=…  → image variant
  DELETE /image/{image_id}            → delete image + variants

Any file (pdf, video, audio, zip, json, …) stored byte-for-byte:
  POST   /files?user_id=…             → store → metadata
  GET    /files/{file_id}             → download (supports Range, ?download=1)
  GET    /files/{file_id}/meta        → metadata
  GET    /files/{file_id}/preview     → small JPEG preview (images only)
  DELETE /files/{file_id}             → delete file

One route per file type — same storage as /files, but only that type is accepted
({type} = audio | video | document | text | archive):
  POST   /{type}?user_id=…            → store (415 if the file is another type)
  GET    /{type}/{file_id}            → stream / download (Range, ?download=1)
  GET    /{type}/{file_id}/meta       → metadata
  DELETE /{type}/{file_id}            → delete file

Common:
  GET    /image/meta?meta_id=…        → metadata by meta_id (images and files)
  GET    /health                      → server status
  GET    /                            → redirects to /admin
  GET    /admin                       → admin panel (Google sign-in, allowed emails only)
"""

import os
from pathlib import Path

from fastapi import APIRouter, FastAPI, UploadFile, File, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

import core
from core import VARIANTS, STORAGE, parse_id, clean_user_id, read_capped, index
import admin

# ── App ────────────────────────────────────────────────────────────────────────
app = FastAPI(title="PixelVault", version=core.VERSION)

# CORS for the public API. Comma-separated list in .env, "*" by default.
_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Content-Range", "Accept-Ranges", "X-File-Id"],
)

admin.install(app)
app.include_router(admin.router)
app.mount(
    "/admin/static",
    StaticFiles(directory=Path(__file__).parent / "static" / "admin"),
    name="admin-static",
)


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/admin")      # 307, so browsers don't cache it permanently


@app.on_event("startup")
def _backfill_index():
    added = index.backfill(core.META_DIR)
    if added:
        print(f"[pixelvault] indexed {added} existing metadata files")


IMMUTABLE = "public, max-age=31536000, immutable"


# ═══ Images ════════════════════════════════════════════════════════════════════

@app.post("/upload", summary="Upload image → optimized variants + metadata")
async def upload(
    file: UploadFile = File(...),
    user_id: str = Query(..., description="User ID from your auth system"),
):
    user_id = clean_user_id(user_id)
    raw = await read_capped(file)
    meta = await run_in_threadpool(core.process_upload, raw, user_id, file.filename)

    # return to client — client MUST save this
    return JSONResponse({
        "ok": True,
        "meta_id":      meta["meta_id"],     # ← save this, use for metadata lookups
        "image_id":     meta["image_id"],    # ← save this, use for image requests
        "original_res": meta["original_res"],
        "original_kb":  meta["original_kb"],
        "uploaded_at":  meta["uploaded_at"],
        "variants":     meta["variants"],
        "hint": "Save meta_id and image_id locally. Use them on next requests.",
    })


@app.get("/image", summary="Get image by image_id + variant")
async def get_image(
    image_id: str = Query(..., description="image_id from upload response"),
    variant:  str = Query("medium", description="thumb | medium | large"),
):
    if variant not in VARIANTS:
        raise HTTPException(400, f"Invalid variant. Choose: {', '.join(VARIANTS)}")
    image_id = parse_id(image_id, "image_id")

    path = STORAGE / variant / f"{image_id}.jpg"
    if not path.exists():
        raise HTTPException(404, f"Image not found: {image_id} / {variant}")

    return FileResponse(
        path,
        media_type="image/jpeg",
        headers={
            "Cache-Control": IMMUTABLE,
            "X-Content-Type-Options": "nosniff",
            "X-Image-Id":    image_id,
            "X-Variant":     variant,
        },
    )


@app.get("/image/meta", summary="Get metadata by meta_id (images and files)")
async def get_meta(
    meta_id: str = Query(..., description="meta_id from upload response"),
):
    return JSONResponse(core.read_meta(meta_id))


@app.delete("/image/{image_id}", summary="Delete image and all its variants")
async def delete_image(image_id: str):
    item = index.get(parse_id(image_id, "image_id"))
    if item and item["kind"] != "image":
        raise HTTPException(404, f"Image not found: {image_id} (use DELETE /files/{{id}} for files)")
    removed = await run_in_threadpool(core.delete_object, image_id)
    return {"ok": True, "deleted": image_id, "variants_removed": removed}


# ═══ Files (any type) ══════════════════════════════════════════════════════════

# Types a browser may render inline. Everything else downloads as an attachment,
# and nothing user-uploaded can run scripts on this origin (CSP sandbox + nosniff).
def _inline_ok(ct: str) -> bool:
    if ct == "image/svg+xml":
        return False
    return ct.startswith(("image/", "video/", "audio/")) or ct in ("application/pdf", "text/plain")


def file_response(item: dict, download: bool = False, view: str | None = None) -> FileResponse:
    path = core.file_path(item["id"])
    if not path.exists():
        raise HTTPException(404, f"File missing on disk: {item['id']}")
    ct = item["content_type"] or "application/octet-stream"
    headers = {
        "Cache-Control": IMMUTABLE,
        "X-Content-Type-Options": "nosniff",
        "X-File-Id": item["id"],
    }
    if view == "text":                       # admin panel text preview
        media, disposition = "text/plain; charset=utf-8", "inline"
    else:
        media = ct
        disposition = "inline" if (_inline_ok(ct) and not download) else "attachment"
    if not (ct == "application/pdf" and disposition == "inline"):
        headers["Content-Security-Policy"] = "sandbox"   # PDF viewer needs to run
    return FileResponse(
        path, media_type=media, filename=item["filename"] or item["id"],
        content_disposition_type=disposition, headers=headers,
    )


def _get_file_item(file_id: str) -> dict:
    item = index.get(parse_id(file_id, "file_id"))
    if not item or item["kind"] != "file":
        raise HTTPException(404, f"File not found: {file_id}")
    return item


@app.post("/files", summary="Upload any file → stored as-is + metadata")
async def upload_file(
    file: UploadFile = File(...),
    user_id: str = Query(..., description="User ID from your auth system"),
):
    user_id = clean_user_id(user_id)
    await file.seek(0)
    meta = await run_in_threadpool(core.store_file, file.file, file.filename, file.content_type, user_id)
    return JSONResponse({
        "ok": True,
        **meta,
        "url": f"/files/{meta['file_id']}",
        "hint": "Save meta_id and file_id locally. Use them on next requests.",
    })


@app.get("/files/{file_id}", summary="Download a file (Range supported)")
async def get_file(
    file_id: str,
    download: bool = Query(False, description="Force download instead of inline view"),
    view: str | None = Query(None, include_in_schema=False),
):
    return file_response(_get_file_item(file_id), download=download, view=view)


@app.get("/files/{file_id}/meta", summary="Get a file's metadata")
async def get_file_meta(file_id: str):
    return JSONResponse(core.read_meta(_get_file_item(file_id)["meta_id"]))


@app.get("/files/{object_id}/preview", summary="Small JPEG preview (images and image files)")
async def get_preview(object_id: str):
    object_id = parse_id(object_id, "id")
    path = core.preview_path(object_id)
    if not path.exists():
        path = STORAGE / "thumb" / f"{object_id}.jpg"      # optimized images
    if not path.exists():
        raise HTTPException(404, "No preview for this item")
    return FileResponse(path, media_type="image/jpeg",
                        headers={"Cache-Control": IMMUTABLE, "X-Content-Type-Options": "nosniff"})


@app.delete("/files/{file_id}", summary="Delete a file")
async def delete_file(file_id: str):
    _get_file_item(file_id)
    removed = await run_in_threadpool(core.delete_object, file_id)
    return {"ok": True, "deleted": file_id, "removed": removed}


# ═══ Per-type routes ═══════════════════════════════════════════════════════════

# Images keep their own /upload + /image routes; "other" is only served by /files.
TYPE_ROUTES = ("audio", "video", "document", "text", "archive")


def _type_router(category: str) -> APIRouter:
    """/{category} routes: the /files API restricted to one category."""
    router = APIRouter(prefix=f"/{category}", tags=[category])

    def get_item(file_id: str) -> dict:
        item = _get_file_item(file_id)
        if item["category"] != category:
            raise HTTPException(404, f"{category.capitalize()} file not found: {file_id}")
        return item

    @router.post("", summary=f"Upload {category} file", name=f"upload_{category}")
    async def upload_typed(
        file: UploadFile = File(...),
        user_id: str = Query(..., description="User ID from your auth system"),
    ):
        user_id = clean_user_id(user_id)
        await file.seek(0)
        meta = await run_in_threadpool(
            core.store_file, file.file, file.filename, file.content_type, user_id, category)
        return JSONResponse({
            "ok": True,
            **meta,
            "url": f"/{category}/{meta['file_id']}",
            "hint": "Save meta_id and file_id locally. Use them on next requests.",
        })

    @router.get("/{file_id}", summary=f"Get {category} file (Range supported)", name=f"get_{category}")
    async def get_typed(
        file_id: str,
        download: bool = Query(False, description="Force download instead of inline view"),
    ):
        return file_response(get_item(file_id), download=download)

    @router.get("/{file_id}/meta", summary=f"Get {category} metadata", name=f"get_{category}_meta")
    async def get_typed_meta(file_id: str):
        return JSONResponse(core.read_meta(get_item(file_id)["meta_id"]))

    @router.delete("/{file_id}", summary=f"Delete {category} file", name=f"delete_{category}")
    async def delete_typed(file_id: str):
        get_item(file_id)
        removed = await run_in_threadpool(core.delete_object, file_id)
        return {"ok": True, "deleted": file_id, "removed": removed}

    return router


for _category in TYPE_ROUTES:
    app.include_router(_type_router(_category))


# ═══ Health ════════════════════════════════════════════════════════════════════

@app.get("/health")
async def health():
    t = index.totals()
    return {
        "status":         "ok",
        "version":        core.VERSION,
        "total_objects":  t["objects"],
        "total_images":   t["images"],
        "total_files":    t["files"],
        "total_meta":     t["objects"],
        "hot_storage_mb": round(t["stored_kb"] / 1024, 2),
        "variants":       list(VARIANTS.keys()),
    }
