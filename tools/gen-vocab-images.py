#!/usr/bin/env python3
"""离线预置配图批量生成器（KN 摸鱼背单词）。

按词本顺序读取内嵌例句库，为每个词条的每条例句生成一张 256×256 JPEG 记忆图，
写入 SQLite（默认 src-tauri/assets/vocab/images.db），随程序内嵌、装完即可离线使用。

用法示例：
  set KN_VOCAB_IMAGE_KEY=sk-...
  python tools/gen-vocab-images.py --book Oxford3000 --limit 20 --examples-per-word 3 \
      --concurrency 2 --min-interval 2.0

特性：
  - 断点续跑：已存在 (word, example_en, prompt_version) 的图直接跳过；
  - 限速：全局最小请求间隔 --min-interval 秒，并发 --concurrency 个请求；
  - 退避重试：429 / 5xx / 网络错误按 5s、15s、30s 重试；401/403 立即停止；
  - 提示词与 Rust 端 build_prompt 保持一致；预置库用 v5-scene：每张图按
    `tools/vocab-scene-briefs.json` 里为该「单词 + 例句」单独设计的场景简述生成画面
   （没有简述的例句才退回「释义 + 义项 + 例句 + 场景」通用模板）。
"""
import argparse
import base64
import concurrent.futures
import gzip
import io
import json
import os
import random
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCAB_DIR = os.path.join(ROOT, "src-tauri", "assets", "vocab")
DEFAULT_DB = os.path.join(VOCAB_DIR, "images.db")
DEFAULT_BASE_URL = "https://ai01.teleapi.top/draw-api/v1"
DEFAULT_MODEL = "xiadeng-image-1"
DEFAULT_SIZE = "1*1"
PROMPT_VERSION = "v5-scene"
DEFAULT_BRIEFS = os.path.join(ROOT, "tools", "vocab-scene-briefs.json")
THUMB_SIZE = 256
THUMB_QUALITY = 78
# 有的网关（Cloudflare 前置）会拒绝非浏览器 User-Agent（403 error code 1010），统一带浏览器 UA；
# 默认接口是用户指定的 teleapi 绘图接口（OpenAI 兼容，模型 xiadeng-image-1，最小尺寸 1*1）。
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

SCENE_HINTS = {
    "日常": "everyday life", "名言": "a famous quotation", "词典例句": "a dictionary example",
    "新闻": "news", "交际": "social communication", "习语": "an idiom", "数量": "quantity",
    "天气": "weather", "体育": "sports", "谚语": "a proverb", "家庭": "family life",
    "科普": "popular science", "科学": "science", "影视台词": "a movie or TV dialogue",
    "对话": "a dialogue / conversation", "科技": "technology", "饮食": "food and drink",
    "健康": "health", "时间": "time", "爱情": "romance", "音乐": "music",
    "校园": "campus / school life", "旅行": "travel", "口语": "spoken English",
    "交通": "transport", "幽默": "humor", "节日": "a festival", "购物": "shopping",
    "工作": "work", "动物": "animals", "问路": "asking for directions", "宗教": "religion",
    "年龄": "age", "金钱": "money", "艺术": "art", "政治": "politics", "电话": "a phone call",
    "自然": "nature", "战争": "war", "教育": "education", "影视": "film and television",
    "俚语": "slang", "正式": "a formal setting", "法律": "law", "商务": "business",
    "颜色": "colors", "历史": "history", "文学": "literature", "书籍": "books",
    "环境": "the environment",
}


def scene_hint(scene):
    scene = (scene or "").strip()
    if not scene:
        return ""
    return SCENE_HINTS.get(scene, scene)[:60]


def build_prompt(word, meaning, example=None, scene=None, sense=None, scene_brief=None):
    word = (word or "").strip()
    if isinstance(meaning, (list, tuple)):
        meaning = "；".join(str(x) for x in meaning)
    meaning = " ".join((meaning or "").split())[:240]
    if not meaning:
        meaning = 'the word "%s" itself' % word
    example = " ".join((example or "").split())[:220]
    sense = " ".join((sense or "").split())[:120]
    hint = scene_hint(scene)
    sense_part = (" Sense: %s." % sense) if sense else ""
    brief = " ".join((scene_brief or "").split())[:900]
    if brief:
        # 每个例句单独设计的画面：与 Rust 端 build_prompt 的 scene_brief 分支逐字一致。
        example_part = (" Example sentence: %s%s" % (example, "" if example[-1:] in ".!?\"" else ".")) if example else ""
        return (
            'A bright, clear illustration for the English word "%s" in a square picture. '
            "The word here means: %s.%s%s Scene to draw — %s Style: colorful digital illustration, "
            "clean shapes, expressive faces, the main subjects fill the square frame, soft natural "
            "lighting. Strictly no text, no letters, no numbers, no logos, no captions, no speech "
            "bubbles, no watermark." % (word, meaning, sense_part, example_part, brief)
        )
    if not example:
        return (
            'A vivid, memorable educational illustration for the English word "%s". Meaning: %s.%s '
            "Show a single clear, concrete scene that directly depicts this meaning in an obvious and "
            "memorable way, like a flashcard picture. Bright colors, simple composition, strong visual "
            "metaphor, no text, no letters, no watermark." % (word, meaning, sense_part)
        )
    scene_part = (" Usage scene: %s." % hint) if hint else ""
    example_part = " Real-life example sentence: %s%s" % (
        example, "" if example[-1:] in ".!?\"" else ".")
    return (
        'A vivid, memorable educational illustration for the English word "%s". Meaning: %s.%s '
        "%s%s Draw the concrete situation described by this example "
        "sentence — the people, actions, objects and setting that make the word's usage in this scene "
        "obvious and memorable, like a flashcard picture. Bright colors, simple composition, strong "
        "visual metaphor, no text, no letters, no watermark."
        % (word, meaning, sense_part, example_part, scene_part)
    )


def pick_examples(rows, limit):
    """按义项选例句：每个不同义项取首条，再用无义项例句补位，最多 limit 条（0=全部）。

    返回 [(原始下标, row)]，保持例句库原顺序。这样多义词每个常见义项各有一张图，
    不会因为前几条都是同一个义项的 Tatoeba 例句而漏掉别的意思。
    """
    if limit <= 0:
        limit = len(rows)
    seen_sense = set()
    seen_en = set()
    picked = []
    # 先每个义项各取首条
    for idx, r in enumerate(rows):
        en = r[0] if len(r) > 0 else ""
        sense = r[6] if len(r) > 6 else ""
        if not en or not sense or sense in seen_sense or en in seen_en:
            continue
        seen_sense.add(sense)
        seen_en.add(en)
        picked.append((idx, r))
        if len(picked) >= limit:
            break
    # 再用无义项（Tatoeba 等）例句补位
    for idx, r in enumerate(rows):
        if len(picked) >= limit:
            break
        en = r[0] if len(r) > 0 else ""
        sense = r[6] if len(r) > 6 else ""
        if not en or sense or en in seen_en:
            continue
        seen_en.add(en)
        picked.append((idx, r))
    picked.sort(key=lambda x: x[0])
    return picked


def word_key(word):
    return " ".join((word or "").split()).lower()


def load_examples():
    with gzip.open(os.path.join(VOCAB_DIR, "examples.json.gz"), "rt", encoding="utf-8") as fh:
        return json.load(fh)


def load_briefs(path):
    """读取逐图场景简述：数组 [{word, example_en, sense, scene_brief, alt_scene_brief?}] →
    {(word_key, example_en): (brief, sense, alt_brief)}。

    alt_scene_brief 是可选的备选画面：个别提示词会被上游审核误拦（HTTP 502 content_blocked），
    重试同一句没用，这时改用备选画面再请求一次，库内记录实际使用的 scene_brief / prompt。
    """
    if not path or not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    out = {}
    for item in data if isinstance(data, list) else []:
        word = item.get("word") or ""
        en = item.get("example_en") or ""
        brief = " ".join((item.get("scene_brief") or "").split())
        alt = " ".join((item.get("alt_scene_brief") or "").split())
        if word and en and brief:
            out[(word_key(word), en)] = (brief[:900], item.get("sense") or "", alt[:900])
    return out


def load_book(book_id):
    path = os.path.join(VOCAB_DIR, book_id + ".json")
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def book_order(book_id):
    """返回 [(word, meaning)]；book_id 为 all 时按预置词本顺序遍历并去重。"""
    def meaning_of(x):
        t = x.get("trans")
        if t is None:
            t = x.get("meaning") or x.get("zh") or ""
        if isinstance(t, (list, tuple)):
            t = "；".join(str(v) for v in t)
        return str(t or "")
    if book_id != "all":
        return [(x["name"], meaning_of(x)) for x in load_book(book_id)]
    seen = set()
    out = []
    for name in sorted(os.listdir(VOCAB_DIR)):
        if not name.endswith(".json") or name in ("examples.json", "images.json"):
            continue
        try:
            arr = json.load(open(os.path.join(VOCAB_DIR, name), encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(arr, list):
            continue
        for x in arr:
            w = x.get("name")
            if not w or word_key(w) in seen:
                continue
            seen.add(word_key(w))
            out.append((w, meaning_of(x)))
    return out


SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word TEXT NOT NULL,
    word_raw TEXT NOT NULL,
    book TEXT NOT NULL,
    meaning TEXT NOT NULL,
    example_index INTEGER NOT NULL,
    example_en TEXT NOT NULL,
    example_zh TEXT NOT NULL DEFAULT '',
    example_sense TEXT NOT NULL DEFAULT '',
    scene TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    scene_brief TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    model TEXT NOT NULL,
    size TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT 'image/jpeg',
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(word, example_en, prompt_version)
);
CREATE INDEX IF NOT EXISTS idx_images_word ON images(word);
"""


def open_db(path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    con = sqlite3.connect(path, timeout=30, check_same_thread=False)
    con.executescript(SCHEMA)
    cols = {row[1] for row in con.execute("PRAGMA table_info(images)")}
    if "scene_brief" not in cols:
        # 旧库（v4 及以前）没有逐图场景简述列：原地加列，默认空串，不影响已有图。
        con.execute("ALTER TABLE images ADD COLUMN scene_brief TEXT NOT NULL DEFAULT ''")
    con.execute("PRAGMA journal_mode=DELETE")
    con.execute("INSERT OR REPLACE INTO meta(key, value) VALUES('schema_version', '1')")
    con.execute("INSERT OR REPLACE INTO meta(key, value) VALUES('prompt_version', ?)", (PROMPT_VERSION,))
    con.commit()
    return con


def shrink_image(raw):
    im = Image.open(io.BytesIO(raw))
    im = im.convert("RGB")
    w, h = im.size
    side = min(w, h)
    left = (w - side) // 2
    top = (h - side) // 2
    im = im.crop((left, top, left + side, top + side)).resize((THUMB_SIZE, THUMB_SIZE), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=THUMB_QUALITY, optimize=True)
    return buf.getvalue()


class RateLimiter:
    def __init__(self, min_interval):
        self.min_interval = max(0.0, float(min_interval))
        self.lock = threading.Lock()
        self.next_at = 0.0

    def wait(self):
        with self.lock:
            now = time.monotonic()
            slot = max(now, self.next_at)
            self.next_at = slot + self.min_interval
        delay = slot - time.monotonic()
        if delay > 0:
            time.sleep(delay)


class FatalError(Exception):
    pass


class ContentBlockedError(Exception):
    """上游审核拦截（HTTP 502 content_blocked）：重试同一句提示词没有意义，交给备选画面。"""
    pass


def call_api(base_url, model, size, key, prompt, timeout, max_retries, limiter, stats):
    url = base_url.rstrip("/") + "/images/generations"
    body = json.dumps({
        "model": model, "prompt": prompt, "n": 1,
        "response_format": "b64_json", "size": size,
    }).encode("utf-8")
    last_err = None
    for attempt in range(max_retries + 1):
        limiter.wait()
        stats["requests"] += 1
        req = urllib.request.Request(url, data=body, method="POST", headers={
            "Authorization": "Bearer " + key,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        })
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            data = payload.get("data") or []
            if not data:
                raise RuntimeError("响应里没有 data: " + json.dumps(payload, ensure_ascii=False)[:200])
            item = data[0]
            if item.get("b64_json"):
                raw = base64.b64decode(item["b64_json"])
            elif item.get("url"):
                with urllib.request.urlopen(item["url"], timeout=timeout) as r2:
                    raw = r2.read()
            else:
                raise RuntimeError("响应里没有 b64_json 或 url")
            return raw
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", "replace")[:300]
            except Exception:
                pass
            last_err = "HTTP %s %s" % (e.code, detail)
            if e.code in (401, 403):
                raise FatalError("鉴权失败（%s），停止生成以免继续无效请求：%s" % (e.code, detail))
            if "content_blocked" in detail:
                raise ContentBlockedError(last_err)
            if e.code == 429 or 500 <= e.code < 600:
                wait = [5, 15, 30][min(attempt, 2)] + random.uniform(0, 2)
                print("  [retry %d/%d] %s，%.1fs 后重试" % (attempt + 1, max_retries, last_err, wait), flush=True)
                time.sleep(wait)
                continue
            raise RuntimeError(last_err)
        except FatalError:
            raise
        except Exception as e:
            last_err = "%s: %s" % (type(e).__name__, e)
            if attempt < max_retries:
                wait = [5, 15, 30][min(attempt, 2)] + random.uniform(0, 2)
                print("  [retry %d/%d] %s，%.1fs 后重试" % (attempt + 1, max_retries, last_err, wait), flush=True)
                time.sleep(wait)
                continue
            raise RuntimeError(last_err)
    raise RuntimeError(last_err or "未知错误")


def main():
    global PROMPT_VERSION
    ap = argparse.ArgumentParser(description="KN 离线预置配图批量生成器")
    ap.add_argument("--book", default="Oxford3000", help="词本 id，或 all 遍历全部预置词本")
    ap.add_argument("--words", default="", help="逗号分隔的指定单词（覆盖 --book 顺序）")
    ap.add_argument("--limit", type=int, default=0, help="最多处理多少个词（0=不限）")
    ap.add_argument("--examples-per-word", type=int, default=4,
                    help="每个词最多生成几张图（默认 4：常见义项各一张，0=全部例句）")
    ap.add_argument("--concurrency", type=int, default=2, help="并发请求数（建议 2–3）")
    ap.add_argument("--min-interval", type=float, default=2.0, help="两次请求开始之间的最小间隔秒数")
    ap.add_argument("--db", default=DEFAULT_DB)
    ap.add_argument("--briefs", default=DEFAULT_BRIEFS,
                    help="逐图场景简述 JSON（默认 tools/vocab-scene-briefs.json；传空串则全部走通用模板）")
    ap.add_argument("--allow-missing-briefs", action="store_true",
                    help="允许缺少场景简述的例句退回通用模板（默认缺一条就报错，保证预置图逐张设计）")
    ap.add_argument("--prune-old-versions", action="store_true",
                    help="生成完成后删掉旧提示词版本的图并 VACUUM（重建内嵌库时用）")
    ap.add_argument("--base-url", default=DEFAULT_BASE_URL)
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--size", default=DEFAULT_SIZE)
    ap.add_argument("--prompt-version", default=PROMPT_VERSION)
    ap.add_argument("--timeout", type=float, default=180.0)
    ap.add_argument("--max-retries", type=int, default=3)
    ap.add_argument("--dry-run", action="store_true", help="只打印提示词，不调用接口、不写库")
    args = ap.parse_args()

    PROMPT_VERSION = args.prompt_version
    key = os.environ.get("KN_VOCAB_IMAGE_KEY", "").strip()
    if not key and not args.dry_run:
        print("缺少环境变量 KN_VOCAB_IMAGE_KEY", file=sys.stderr)
        return 2
    # 预置配图只使用用户指定的接口：一旦显式传了别家地址就拒绝，避免误用其他供应商。
    expected_base = "https://ai01.teleapi.top/draw-api/v1"
    if args.base_url.rstrip("/") != expected_base:
        print("只允许使用接口 %s（当前 --base-url=%s）" % (expected_base, args.base_url), file=sys.stderr)
        return 2
    if args.model != DEFAULT_MODEL:
        print("只允许使用模型 %s（当前 --model=%s）" % (DEFAULT_MODEL, args.model), file=sys.stderr)
        return 2

    examples = load_examples()
    briefs = load_briefs(args.briefs)
    if args.words:
        wanted = [w.strip() for w in args.words.split(",") if w.strip()]
        meaning_map = {}
        for w, m in book_order("all"):
            meaning_map.setdefault(word_key(w), m)
        order = [(w, meaning_map.get(word_key(w), "")) for w in wanted]
    else:
        order = book_order(args.book)
    if args.limit > 0:
        order = order[:args.limit]

    con = open_db(args.db)
    existing = set()
    for row in con.execute("SELECT word, example_en FROM images WHERE prompt_version = ?", (PROMPT_VERSION,)):
        existing.add((row[0], row[1]))

    tasks = []
    missing_briefs = []
    skipped = 0
    for word, meaning in order:
        rows = examples.get(word_key(word), [])
        if not rows:
            continue
        picked = pick_examples(rows, args.examples_per_word)
        for idx, r in picked:
            en = r[0] if len(r) > 0 else ""
            zh = r[1] if len(r) > 1 else ""
            source = r[2] if len(r) > 2 else ""
            scene = r[3] if len(r) > 3 else ""
            by = r[4] if len(r) > 4 else ""
            sense = r[6] if len(r) > 6 else ""
            if not en:
                continue
            if (word_key(word), en) in existing:
                skipped += 1
                continue
            brief_entry = briefs.get((word_key(word), en))
            scene_brief = brief_entry[0] if brief_entry else ""
            alt_scene_brief = brief_entry[2] if brief_entry and len(brief_entry) > 2 else ""
            if not scene_brief:
                missing_briefs.append((word, en))
            prompt = build_prompt(word, meaning, en, scene, sense, scene_brief)
            alt_prompt = build_prompt(word, meaning, en, scene, sense, alt_scene_brief) if alt_scene_brief else ""
            tasks.append({
                "word": word, "key": word_key(word), "meaning": meaning, "index": idx,
                "en": en, "zh": zh, "source": source, "scene": scene, "by": by,
                "sense": sense, "scene_brief": scene_brief, "prompt": prompt,
                "alt_scene_brief": alt_scene_brief, "alt_prompt": alt_prompt,
            })

    print("词条 %d，待生成 %d 张，已存在跳过 %d 张，逐图场景简述 %d 条（缺 %d 条），并发 %d，最小间隔 %.1fs，库 %s" % (
        len(order), len(tasks), skipped, len(briefs), len(missing_briefs), args.concurrency, args.min_interval, args.db), flush=True)
    if missing_briefs and not args.allow_missing_briefs and PROMPT_VERSION == "v5-scene":
        print("缺少逐图场景简述 %d 条，例如：%s" % (len(missing_briefs), missing_briefs[:5]), file=sys.stderr)
        if not args.dry_run:
            return 2
    if args.dry_run:
        for t in tasks[:10]:
            print("---", t["word"], t["index"], "\n" + t["prompt"])
        return 0
    if not tasks:
        print("没有需要生成的图片。")
        return 0

    limiter = RateLimiter(args.min_interval)
    stats = {"requests": 0, "ok": 0, "fail": 0}
    lock = threading.Lock()
    fatal = {"err": None}
    started = time.time()

    def work(t):
        if fatal["err"]:
            return
        try:
            prompt_used = t["prompt"]
            brief_used = t["scene_brief"]
            try:
                raw = call_api(args.base_url, args.model, args.size, key, prompt_used,
                               args.timeout, args.max_retries, limiter, stats)
            except ContentBlockedError as e:
                if not t["alt_prompt"]:
                    raise
                print("  [fallback] %s #%d 原提示词被上游审核拦截（%s），改用备选场景" % (
                    t["word"], t["index"], e), flush=True)
                prompt_used = t["alt_prompt"]
                brief_used = t["alt_scene_brief"]
                raw = call_api(args.base_url, args.model, args.size, key, prompt_used,
                               args.timeout, args.max_retries, limiter, stats)
            thumb = shrink_image(raw)
            with lock:
                con.execute(
                    "INSERT OR IGNORE INTO images(word, word_raw, book, meaning, example_index, example_en, "
                    "example_zh, example_sense, scene, source, scene_brief, prompt, prompt_version, model, size, mime, "
                    "width, height, bytes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (t["key"], t["word"], args.book, t["meaning"], t["index"], t["en"], t["zh"], t["sense"],
                     t["scene"], t["source"], brief_used, prompt_used, PROMPT_VERSION, args.model, args.size,
                     "image/jpeg", THUMB_SIZE, THUMB_SIZE, sqlite3.Binary(thumb), int(time.time() * 1000)))
                con.commit()
                stats["ok"] += 1
                done = stats["ok"] + stats["fail"]
                print("[%d/%d] %s #%d ok %d bytes (%.1fs)" % (
                    done, len(tasks), t["word"], t["index"], len(thumb), time.time() - started), flush=True)
        except FatalError as e:
            fatal["err"] = str(e)
            print("FATAL:", e, flush=True)
        except Exception as e:
            with lock:
                stats["fail"] += 1
                print("[fail] %s #%d: %s" % (t["word"], t["index"], e), flush=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        futures = [pool.submit(work, t) for t in tasks]
        for f in futures:
            f.result()

    con.execute("INSERT OR REPLACE INTO meta(key, value) VALUES('generated_at', ?)", (str(int(time.time() * 1000)),))
    con.execute("INSERT OR REPLACE INTO meta(key, value) VALUES('generator', ?)", ("tools/gen-vocab-images.py",))
    # meta.model 记库内图片实际使用的模型：库内可能是多个模型分批生成的，不能只看本次参数。
    gen_models = [row[0] for row in con.execute("SELECT DISTINCT model FROM images ORDER BY model")]
    con.execute("INSERT OR REPLACE INTO meta(key, value) VALUES('model', ?)", (" + ".join(gen_models),))
    con.execute("INSERT OR REPLACE INTO meta(key, value) VALUES('size', ?)", (args.size,))
    con.commit()
    if args.prune_old_versions:
        con.execute("DELETE FROM images WHERE prompt_version != ?", (PROMPT_VERSION,))
        con.commit()
        con.execute("VACUUM")
    total = con.execute("SELECT COUNT(*) FROM images").fetchone()[0]
    words = con.execute("SELECT COUNT(DISTINCT word) FROM images").fetchone()[0]
    con.close()
    print("完成：成功 %d，失败 %d，请求 %d，耗时 %.1fs；库内共 %d 张 / %d 词" % (
        stats["ok"], stats["fail"], stats["requests"], time.time() - started, total, words), flush=True)
    return 1 if fatal["err"] else 0


if __name__ == "__main__":
    sys.exit(main())
