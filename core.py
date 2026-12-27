"""
PixelVault core — config, storage, processing and the SQLite index.
Shared by the public API (main.py) and the admin panel (admin.py).

Two kinds of stored objects:
  image → optimized: stored as thumb / medium / large JPEGs, original discarded
  file  → any data (pdf, video, zip, json, …): stored byte-for-byte as uploaded
"""

import io
import os
import re
import uuid
import shutil
import sqlite3
import hashlib
import mimetypes
import threading
import warnings
import unicodedata
from pathlib import Path
from datetime import datetime, timezone, timedelta

import orjson
from dotenv import load_dotenv
from fastapi import HTTPException
from PIL import Image, ImageOps

load_dotenv()

VERSION = "3.0"

# ── Storage layout ─────────────────────────────────────────────────────────────
# storage/{thumb,medium,large}/{image_id}.jpg   → optimized images
# storage/files/{id[:2]}/{file_id}              → any file, stored as uploaded
# storage/previews/{file_id}.jpg                → small preview for image files
# meta/{meta_id}.json                           → metadata (source of truth)
# meta/index.db                                 → SQLite index (listing, search, stats)

STORAGE = Path(os.getenv("STORAGE_DIR", "storage"))
META_DIR = Path(os.getenv("META_DIR", "meta"))
FILES_DIR = STORAGE / "files"
PREVIEW_DIR = STORAGE / "previews"

VARIANTS = {
    "thumb":  {"max_px": 150,  "quality": 40},
    "medium": {"max_px": 720,  "quality": 72},
    "large":  {"max_px": 1080, "quality": 85},
}
PREVIEW_PX = 320

MAX_UPLOAD_MB = float(os.getenv("MAX_UPLOAD_MB", "25"))        # optimized images
MAX_UPLOAD_BYTES = int(MAX_UPLOAD_MB * 1024 * 1024)
MAX_FILE_MB = float(os.getenv("MAX_FILE_MB", "1024"))          # any other file
MAX_FILE_BYTES = int(MAX_FILE_MB * 1024 * 1024)
MAX_IMAGE_PIXELS = int(os.getenv("MAX_IMAGE_PIXELS", "60000000"))  # 60 MP

# Anything above MAX_IMAGE_PIXELS is rejected instead of just warned about
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
warnings.simplefilter("error", Image.DecompressionBombWarning)

META_DIR.mkdir(parents=True, exist_ok=True)
FILES_DIR.mkdir(parents=True, exist_ok=True)
PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
for _v in VARIANTS:
    (STORAGE / _v).mkdir(parents=True, exist_ok=True)

STARTED_AT = datetime.now(timezone.utc)

CATEGORIES = ["image", "video", "audio", "document", "text", "archive", "other"]


# ── Validation ─────────────────────────────────────────────────────────────────

def parse_id(value: str, label: str = "id") -> str:
    """IDs are UUIDs. Anything else is rejected — this also blocks path traversal."""
    try:
        return str(uuid.UUID(value))
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(400, f"Invalid {label}")


def clean_user_id(user_id: str) -> str:
    user_id = (user_id or "").strip()
    if not 1 <= len(user_id) <= 128:
        raise HTTPException(400, "user_id must be 1–128 characters")
    return user_id


def clean_filename(name: str | None) -> str:
    """Keep the original name for display/download; never used as a disk path."""
    name = unicodedata.normalize("NFC", (name or "").replace("\\", "/").split("/")[-1])
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip().strip(".")
    if len(name) > 200:
        stem, dot, ext = name.rpartition(".")
        name = (stem[: 200 - len(ext) - 1] + "." + ext) if dot and len(ext) <= 16 else name[:200]
    return name or "file"


# Slim Docker images have no /etc/mime.types, so register common types ourselves.
for _ext, _type in {
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac",
    ".flac": "audio/flac", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg",
    ".wma": "audio/x-ms-wma", ".amr": "audio/amr", ".weba": "audio/webm",
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska",
    ".mov": "video/quicktime", ".avi": "video/x-msvideo", ".3gp": "video/3gpp",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".odt": "application/vnd.oasis.opendocument.text",
    ".ods": "application/vnd.oasis.opendocument.spreadsheet",
    ".odp": "application/vnd.oasis.opendocument.presentation",
    ".rtf": "application/rtf", ".epub": "application/epub+zip",
    ".7z": "application/x-7z-compressed", ".rar": "application/vnd.rar",
    ".zst": "application/zstd", ".apk": "application/vnd.android.package-archive",
}.items():
    mimetypes.add_type(_type, _ext)


# mimetypes reports these suffixes as an encoding, not a type.
_ENCODING_TYPES = {
    "gzip": "application/gzip", "bzip2": "application/x-bzip2", "xz": "application/x-xz",
}


def guess_content_type(filename: str, declared: str | None) -> str:
    declared = (declared or "").split(";")[0].strip().lower()
    if declared and declared not in ("application/octet-stream", "binary/octet-stream"):
        return declared
    guessed, encoding = mimetypes.guess_type(filename)
    if encoding in _ENCODING_TYPES:          # x.gz, data.csv.gz, x.tar.xz → archive
        return _ENCODING_TYPES[encoding]
    return guessed or "application/octet-stream"


_DOC_TYPES = (
    "application/pdf", "application/msword", "application/rtf", "application/epub+zip",
    "application/vnd.ms-excel", "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument", "application/vnd.oasis.opendocument",
)
_TEXT_TYPES = (
    "application/json", "application/xml", "application/javascript", "application/x-yaml",
    "application/yaml", "application/toml", "application/sql", "application/x-sh",
    "application/x-python", "application/ld+json", "application/geo+json",
)
_ARCHIVE_TYPES = (
    "application/zip", "application/x-zip-compressed", "application/gzip", "application/x-gzip", "application/x-tar",
    "application/x-7z-compressed", "application/vnd.rar", "application/x-rar-compressed",
    "application/x-bzip2", "application/x-xz", "application/zstd", "application/java-archive",
    "application/vnd.android.package-archive", "application/x-apple-diskimage",
)
_TEXT_EXT = {
    "txt", "md", "csv", "tsv", "json", "jsonl", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf",
    "log", "py", "js", "ts", "tsx", "jsx", "kt", "java", "go", "rs", "c", "h", "cpp", "sh", "sql",
    "html", "css", "env", "properties", "gradle", "swift", "rb", "php", "dart", "lua", "r",
}


def categorize(content_type: str, filename: str) -> str:
    ct = content_type.lower()
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ct.startswith("image/"):
        return "image"
    if ct.startswith("video/"):
        return "video"
    if ct.startswith("audio/"):
        return "audio"
    if ct.startswith(_DOC_TYPES):
        return "document"
    if ct.startswith("text/") or ct in _TEXT_TYPES or ct.endswith(("+json", "+xml")) or ext in _TEXT_EXT:
        return "text"
    if ct in _ARCHIVE_TYPES:
        return "archive"
    return "other"


async def read_capped(file) -> bytes:
    buf = bytearray()
    while chunk := await file.read(1024 * 1024):
        buf += chunk
        if len(buf) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, f"Image too large to optimize (max {MAX_UPLOAD_MB:g} MB)")
    return bytes(buf)


# ── Image processing ───────────────────────────────────────────────────────────

def _flatten(img: Image.Image) -> Image.Image:
    """RGB copy; transparent areas go white instead of black."""
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    return img.convert("RGB")


def compress_variant(img: Image.Image, max_px: int, quality: int) -> bytes:
    clone = img.copy()
    clone.thumbnail((max_px, max_px), Image.LANCZOS)
    buf = io.BytesIO()
    clone.save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def _atomic_write(path: Path, data: bytes) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def process_upload(raw: bytes, user_id: str, filename: str | None = None) -> dict:
    """Optimized image: compress → store 3 variants → metadata → index. Blocking."""
    if not raw:
        raise HTTPException(400, "Empty file")
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise HTTPException(413, f"Image too large (max {MAX_IMAGE_PIXELS // 1_000_000} MP)")
    except Exception:
        raise HTTPException(400, "Not a valid image")

    img = ImageOps.exif_transpose(img)   # phone photos come out the right way up
    orig_w, orig_h = img.size
    base = _flatten(img)

    image_id = str(uuid.uuid4())
    meta_id = str(uuid.uuid4())

    variants_meta = {}
    for name, cfg in VARIANTS.items():
        data = compress_variant(base, cfg["max_px"], cfg["quality"])
        _atomic_write(STORAGE / name / f"{image_id}.jpg", data)
        variants_meta[name] = {"size_kb": round(len(data) / 1024, 1)}

    meta = {
        "meta_id":      meta_id,
        "image_id":     image_id,
        "kind":         "image",
        "user_id":      user_id,
        "checksum":     hashlib.md5(raw).hexdigest(),
        "original_res": f"{orig_w}x{orig_h}",
        "original_kb":  round(len(raw) / 1024, 1),
        "uploaded_at":  _now(),
        "variants":     variants_meta,
    }
    if filename:
        meta["filename"] = clean_filename(filename)
    _atomic_write(META_DIR / f"{meta_id}.json", orjson.dumps(meta))
    index.add(meta)
    return meta


# ── Generic file storage ───────────────────────────────────────────────────────

def file_path(file_id: str) -> Path:
    return FILES_DIR / file_id[:2] / file_id


def preview_path(object_id: str) -> Path:
    return PREVIEW_DIR / f"{object_id}.jpg"


def _make_preview(src: Path, dest: Path):
    """Small JPEG preview for raster image files. Returns (w, h) or None."""
    try:
        with Image.open(src) as img:
            img.load()
            img = ImageOps.exif_transpose(img)
            size = img.size
            _atomic_write(dest, compress_variant(_flatten(img), PREVIEW_PX, 70))
            return size
    except Exception:
        return None


def store_file(src, filename: str | None, content_type: str | None, user_id: str,
               expect: str | None = None) -> dict:
    """
    Store any file byte-for-byte. `src` is a binary file object (read synchronously).
    Hashes while copying, enforces MAX_FILE_MB, writes atomically. Blocking.
    `expect` rejects files of any other category before anything is written.
    """
    filename = clean_filename(filename)
    content_type = guess_content_type(filename, content_type)
    category = categorize(content_type, filename)
    if expect and category != expect:
        raise HTTPException(415, f"Expected {expect} file, got {category} ({content_type})")

    file_id = str(uuid.uuid4())
    meta_id = str(uuid.uuid4())
    dest = file_path(file_id)
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")

    md5, size = hashlib.md5(), 0
    try:
        with open(part, "wb") as out:
            while chunk := src.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_FILE_BYTES:
                    raise HTTPException(413, f"File too large (max {MAX_FILE_MB:g} MB)")
                md5.update(chunk)
                out.write(chunk)
        if size == 0:
            raise HTTPException(400, "Empty file")
        os.replace(part, dest)
    finally:
        part.unlink(missing_ok=True)

    meta = {
        "meta_id":      meta_id,
        "file_id":      file_id,
        "kind":         "file",
        "user_id":      user_id,
        "filename":     filename,
        "content_type": content_type,
        "category":     category,
        "size_bytes":   size,
        "size_kb":      round(size / 1024, 1),
        "checksum":     md5.hexdigest(),
        "uploaded_at":  _now(),
        "has_preview":  False,
    }
    if category == "image" and content_type != "image/svg+xml":
        dims = _make_preview(dest, preview_path(file_id))
        if dims:
            meta.update(has_preview=True, original_res=f"{dims[0]}x{dims[1]}")

    _atomic_write(META_DIR / f"{meta_id}.json", orjson.dumps(meta))
    index.add(meta)
    return meta


def read_meta(meta_id: str) -> dict:
    path = META_DIR / f"{parse_id(meta_id, 'meta_id')}.json"
    if not path.exists():
        raise HTTPException(404, f"Metadata not found: {meta_id}")
    return orjson.loads(path.read_bytes())


def delete_object(object_id: str) -> list[str]:
    """Delete an image (all variants) or a file, plus its metadata.
    Returns what was removed; raises 404 if nothing existed."""
    object_id = parse_id(object_id, "id")
    removed = []
    for variant in VARIANTS:
        path = STORAGE / variant / f"{object_id}.jpg"
        if path.exists():
            path.unlink()
            removed.append(variant)
    fp = file_path(object_id)
    if fp.exists():
        fp.unlink()
        removed.append("file")
    pp = preview_path(object_id)
    if pp.exists():
        pp.unlink()

    row = index.remove(object_id)
    if row:
        (META_DIR / f"{row['meta_id']}.json").unlink(missing_ok=True)

    if not removed and not row:
        raise HTTPException(404, f"Nothing found for id: {object_id}")
    return removed


delete_image = delete_object   # backwards-compatible name


def disk_usage() -> dict:
    try:
        u = shutil.disk_usage(STORAGE)
        return {"total_gb": round(u.total / 1e9, 1), "free_gb": round(u.free / 1e9, 1)}
    except OSError:
        return {}


# ── SQLite index ───────────────────────────────────────────────────────────────

class ObjectIndex:
    SORTS = {
        "newest":   "uploaded_at DESC",
        "oldest":   "uploaded_at ASC",
        "largest":  "size_kb DESC",
        "smallest": "size_kb ASC",
        "name":     "COALESCE(filename, id) COLLATE NOCASE ASC",
    }

    def __init__(self, db_path: Path):
        self.db_path = db_path
        self._local = threading.local()
        c = self._conn()
        c.executescript("""
            PRAGMA journal_mode=WAL;
            DROP TABLE IF EXISTS images;            -- v2 image-only index; rebuilt from meta/*.json
            CREATE TABLE IF NOT EXISTS objects (
                id           TEXT PRIMARY KEY,
                meta_id      TEXT UNIQUE NOT NULL,
                kind         TEXT NOT NULL,          -- image | file
                user_id      TEXT NOT NULL,
                filename     TEXT,
                content_type TEXT,
                category     TEXT NOT NULL,
                checksum     TEXT,
                width        INTEGER,
                height       INTEGER,
                size_kb      REAL,                   -- original upload size
                stored_kb    REAL,                   -- what sits on disk
                thumb_kb     REAL,
                medium_kb    REAL,
                large_kb     REAL,
                has_preview  INTEGER DEFAULT 0,
                uploaded_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ix_obj_uploaded ON objects(uploaded_at);
            CREATE INDEX IF NOT EXISTS ix_obj_user     ON objects(user_id);
            CREATE INDEX IF NOT EXISTS ix_obj_kind     ON objects(kind, category);
            CREATE INDEX IF NOT EXISTS ix_obj_checksum ON objects(checksum);
        """)

    def _conn(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(self.db_path, timeout=15)
            conn.row_factory = sqlite3.Row
            self._local.conn = conn
        return conn

    # write
    def add(self, meta: dict) -> None:
        kind = meta.get("kind") or ("file" if "file_id" in meta else "image")
        w, _, h = (meta.get("original_res") or "x").partition("x")
        if kind == "image":
            v = meta.get("variants", {})
            vk = [v.get(n, {}).get("size_kb", 0) for n in ("thumb", "medium", "large")]
            row = (
                meta["image_id"], meta["meta_id"], "image", meta["user_id"], meta.get("filename"),
                "image/jpeg", "image", meta.get("checksum"), int(w or 0), int(h or 0),
                meta.get("original_kb", 0), round(sum(vk), 1), *vk, 1, meta["uploaded_at"],
            )
        else:
            row = (
                meta["file_id"], meta["meta_id"], "file", meta["user_id"], meta.get("filename"),
                meta.get("content_type"), meta.get("category", "other"), meta.get("checksum"),
                int(w) if w else None, int(h) if h else None,
                meta.get("size_kb", 0), meta.get("size_kb", 0), None, None, None,
                1 if meta.get("has_preview") else 0, meta["uploaded_at"],
            )
        with self._conn() as c:
            c.execute("INSERT OR REPLACE INTO objects VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", row)

    def remove(self, object_id: str):
        with self._conn() as c:
            row = c.execute("SELECT * FROM objects WHERE id=?", (object_id,)).fetchone()
            if row:
                c.execute("DELETE FROM objects WHERE id=?", (object_id,))
        return dict(row) if row else None

    def backfill(self, meta_dir: Path) -> int:
        """Index any metadata JSON that isn't in the DB yet (first run / upgrades)."""
        known = {r[0] for r in self._conn().execute("SELECT meta_id FROM objects")}
        added = 0
        for mf in meta_dir.glob("*.json"):
            if mf.stem in known:
                continue
            try:
                self.add(orjson.loads(mf.read_bytes()))
                added += 1
            except Exception as e:
                print(f"[pixelvault] skipped {mf.name}: {e}")
        return added

    # read
    @staticmethod
    def to_api(row) -> dict:
        r = dict(row)
        out = {
            "id":           r["id"],
            "kind":         r["kind"],
            "meta_id":      r["meta_id"],
            "user_id":      r["user_id"],
            "filename":     r["filename"],
            "content_type": r["content_type"],
            "category":     r["category"],
            "checksum":     r["checksum"],
            "width":        r["width"],
            "height":       r["height"],
            "original_res": f"{r['width']}x{r['height']}" if r["width"] else None,
            "size_kb":      r["size_kb"],
            "stored_kb":    r["stored_kb"],
            "has_preview":  bool(r["has_preview"]),
            "uploaded_at":  r["uploaded_at"],
        }
        if r["kind"] == "image":
            out["image_id"] = r["id"]
            out["original_kb"] = r["size_kb"]
            out["variants"] = {name: {"size_kb": r[f"{name}_kb"]} for name in VARIANTS}
            out["url"] = f"/image?image_id={r['id']}&variant=large"
        else:
            out["file_id"] = r["id"]
            out["url"] = f"/files/{r['id']}"
        return out

    def get(self, object_id: str):
        row = self._conn().execute("SELECT * FROM objects WHERE id=?", (object_id,)).fetchone()
        return self.to_api(row) if row else None

    def search(self, q="", user_id="", kind="", category="", sort="newest", limit=24, offset=0):
        where, args = [], []
        if q:
            esc = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            where.append(
                "(id LIKE ? ESCAPE '\\' OR meta_id LIKE ? ESCAPE '\\' OR user_id LIKE ? ESCAPE '\\' "
                "OR filename LIKE ? ESCAPE '\\' OR checksum = ?)"
            )
            args += [esc + "%", esc + "%", esc + "%", "%" + esc + "%", q.lower()]
        if user_id:
            where.append("user_id = ?")
            args.append(user_id)
        if kind in ("image", "file"):
            where.append("kind = ?")
            args.append(kind)
        if category in CATEGORIES:
            where.append("category = ?")
            args.append(category)
        clause = ("WHERE " + " AND ".join(where)) if where else ""
        order = self.SORTS.get(sort, self.SORTS["newest"])
        c = self._conn()
        total = c.execute(f"SELECT COUNT(*) FROM objects {clause}", args).fetchone()[0]
        rows = c.execute(
            f"SELECT * FROM objects {clause} ORDER BY {order} LIMIT ? OFFSET ?",
            args + [limit, offset],
        ).fetchall()
        return [self.to_api(r) for r in rows], total

    def users(self):
        rows = self._conn().execute(
            "SELECT user_id, COUNT(*) n FROM objects GROUP BY user_id ORDER BY n DESC LIMIT 500"
        ).fetchall()
        return [{"user_id": r[0], "count": r[1]} for r in rows]

    def totals(self) -> dict:
        c = self._conn()
        r = c.execute("""
            SELECT COUNT(*), COUNT(DISTINCT user_id),
                   COALESCE(SUM(stored_kb),0),
                   COALESCE(SUM(CASE WHEN kind='image' THEN 1 END),0),
                   COALESCE(SUM(CASE WHEN kind='image' THEN size_kb END),0),
                   COALESCE(SUM(thumb_kb),0), COALESCE(SUM(medium_kb),0), COALESCE(SUM(large_kb),0)
            FROM objects
        """).fetchone()
        by_cat = {
            row[0]: {"count": row[1], "stored_kb": row[2] or 0}
            for row in c.execute(
                "SELECT category, COUNT(*), SUM(stored_kb) FROM objects WHERE kind='file' GROUP BY category"
            )
        }
        return {
            "objects": r[0], "users": r[1], "stored_kb": r[2],
            "images": r[3], "files": r[0] - r[3],
            "images_original_kb": r[4],
            "variant_kb": {"thumb": r[5], "medium": r[6], "large": r[7]},
            "file_categories": by_cat,
        }

    def daily(self, days: int = 30):
        today = datetime.now(timezone.utc).date()
        start = today - timedelta(days=days - 1)
        rows = self._conn().execute(
            "SELECT substr(uploaded_at,1,10) d, "
            "SUM(kind='image'), SUM(kind='file'), SUM(size_kb) "
            "FROM objects WHERE uploaded_at >= ? GROUP BY d",
            (start.isoformat(),),
        ).fetchall()
        by_day = {r[0]: (r[1] or 0, r[2] or 0, r[3] or 0) for r in rows}
        out = []
        for i in range(days):
            d = (start + timedelta(days=i)).isoformat()
            ni, nf, kb = by_day.get(d, (0, 0, 0))
            out.append({"date": d, "images": ni, "files": nf, "count": ni + nf,
                        "uploaded_mb": round(kb / 1024, 2)})
        return out


index = ObjectIndex(META_DIR / "index.db")
