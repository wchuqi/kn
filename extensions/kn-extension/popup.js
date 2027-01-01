// KN 剪藏扩展（PLAN §151）：把当前标签页的网址 / 标题 / 选中文字 POST 到本机 KN MCP 服务的
// `POST /api/clip`（Bearer 读写令牌）。只访问 127.0.0.1 / localhost，不访问外部网络。
// 令牌与端口存在 chrome.storage.local（只在本机浏览器里）。
const DEFAULT_PORT = 41938;
const statusEl = document.getElementById("status");
const tokenEl = document.getElementById("token");
const portEl = document.getElementById("port");
const clipPageBtn = document.getElementById("clip-page");
const clipSelectionBtn = document.getElementById("clip-selection");

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = kind;
}

function endpoint(port) {
  return `http://127.0.0.1:${port}/api/clip`;
}

function isHttpUrl(raw) {
  return typeof raw === "string" && /^https?:\/\//i.test(raw.trim());
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(["knToken", "knPort"]);
  if (typeof stored.knToken === "string") tokenEl.value = stored.knToken;
  if (stored.knPort) portEl.value = String(stored.knPort);
}

async function saveSettings() {
  const port = Number(portEl.value) || DEFAULT_PORT;
  await chrome.storage.local.set({ knToken: tokenEl.value.trim(), knPort: port });
}

async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

async function selectedText(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => String(window.getSelection() ?? ""),
    });
    return String(results?.[0]?.result ?? "").trim();
  } catch {
    return "";
  }
}

async function clip(includeSelection) {
  const token = tokenEl.value.trim();
  if (!token) {
    setStatus("请先填写 KN MCP 读写令牌（在 KN「更多 → MCP Server…」里复制）。", "error");
    return;
  }
  const port = Number(portEl.value) || DEFAULT_PORT;
  await saveSettings();
  const tab = await activeTab();
  if (!tab || !isHttpUrl(tab.url)) {
    setStatus("当前标签页不是 http(s) 网页，无法剪藏。", "error");
    return;
  }
  clipPageBtn.disabled = true;
  clipSelectionBtn.disabled = true;
  setStatus("正在剪藏…");
  try {
    const selection = includeSelection ? await selectedText(tab.id) : "";
    if (includeSelection && !selection) {
      setStatus("当前页面没有选中文字；可以点「剪藏当前页」。", "error");
      return;
    }
    const res = await fetch(endpoint(port), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url: tab.url, title: tab.title ?? "", selection }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      setStatus(`剪藏失败：${data?.error ?? `HTTP ${res.status}`}`, "error");
      return;
    }
    setStatus(`已剪藏：${data.path}（${data.chars} 字）`, "ok");
  } catch (err) {
    setStatus(`剪藏失败：连不上本机 KN（${String(err)}）。请确认 KN 已打开且 MCP Server 正在运行。`, "error");
  } finally {
    clipPageBtn.disabled = false;
    clipSelectionBtn.disabled = false;
  }
}

clipPageBtn.addEventListener("click", () => void clip(false));
clipSelectionBtn.addEventListener("click", () => void clip(true));
tokenEl.addEventListener("change", () => void saveSettings());
portEl.addEventListener("change", () => void saveSettings());
void loadSettings();
