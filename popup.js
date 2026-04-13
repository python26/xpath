const xpathInput = document.getElementById("xpathInput");
const runButton = document.getElementById("runButton");
const clearButton = document.getElementById("clearButton");
const resultCount = document.getElementById("resultCount");
const resultList = document.getElementById("resultList");
const statusText = document.getElementById("statusText");
const timingText = document.getElementById("timingText");

let sessionPort = null;
let sessionTabId = null;
let latestResults = [];
let activeResultIndex = -1;

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    throw new Error("未找到当前活动标签页。");
  }
  return tab;
}

function setStatus(message, timeMs = null) {
  statusText.textContent = message;
  timingText.textContent = typeof timeMs === "number" ? `${timeMs} ms` : "0 ms";
}

function createResultItem(item, index) {
  const li = document.createElement("li");
  li.className = "result-item";
  li.dataset.index = String(index);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "result-card";

  const idx = document.createElement("div");
  idx.className = "index";
  idx.textContent = `#${index + 1}`;

  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = `${item.kind} | ${item.label}`;

  const path = document.createElement("div");
  path.className = "path";
  path.textContent = item.path;

  const text = document.createElement("div");
  text.className = "text";
  text.textContent = item.preview || "(无文本内容)";

  button.append(idx, meta, path, text);
  li.appendChild(button);

  button.addEventListener("click", () => focusResult(index));
  button.addEventListener("mouseenter", () => hoverResult(index));

  return li;
}

function renderResults(results) {
  latestResults = results;
  resultList.innerHTML = "";
  resultCount.textContent = `匹配 ${results.length} 个节点`;

  if (!results.length) {
    activeResultIndex = -1;
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "没有匹配到节点。";
    resultList.appendChild(empty);
    return;
  }

  results.forEach((item, index) => {
    resultList.appendChild(createResultItem(item, index));
  });

  if (activeResultIndex >= results.length) {
    activeResultIndex = -1;
  }

  if (results.length && activeResultIndex === -1) {
    setActiveResult(0, false);
  } else if (activeResultIndex !== -1) {
    setActiveResult(activeResultIndex, false);
  }
}

function updateActiveCard() {
  resultList.querySelectorAll(".result-card").forEach((card, index) => {
    card.classList.toggle("is-active", index === activeResultIndex);
  });
}

function setActiveResult(index, syncToPage = true) {
  activeResultIndex = index;
  updateActiveCard();
  if (syncToPage) {
    focusResult(index);
  }
}

async function ensureContentScript(tab) {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "PING_XPATH_INSPECTOR" });
    return;
  } catch (error) {
    const message = String(error?.message || "");
    const cannotInject =
      tab.url?.startsWith("chrome://") ||
      tab.url?.startsWith("chrome-extension://") ||
      tab.url?.startsWith("edge://") ||
      tab.url?.startsWith("about:");

    if (cannotInject) {
      throw new Error("当前页面不允许注入扩展脚本，例如 chrome:// 页面。");
    }

    if (!message.includes("Receiving end does not exist")) {
      throw error;
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });
  }
}

async function ensureSessionPort() {
  const tab = await getActiveTab();

  if (sessionPort && sessionTabId === tab.id) {
    return sessionPort;
  }

  await ensureContentScript(tab);

  if (sessionPort) {
    sessionPort.disconnect();
  }

  sessionPort = chrome.tabs.connect(tab.id, { name: "xpath-inspector-session" });
  sessionTabId = tab.id;

  sessionPort.onDisconnect.addListener(() => {
    sessionPort = null;
    sessionTabId = null;
  });

  return sessionPort;
}

async function sendToPage(type, payload = {}) {
  const tab = await getActiveTab();
  await ensureContentScript(tab);
  return chrome.tabs.sendMessage(tab.id, { type, ...payload });
}

async function runXPath() {
  const expression = xpathInput.value.trim();
  if (!expression) {
    renderResults([]);
    setStatus("请输入 XPath 表达式。");
    return;
  }

  setStatus("正在执行...");

  try {
    await ensureSessionPort();
    const response = await sendToPage("EVALUATE_XPATH", { expression });
    if (!response?.ok) {
      throw new Error(response?.error || "执行失败。");
    }
    renderResults(response.results);
    setStatus("页面高亮已更新。", response.elapsedMs ?? 0);
  } catch (error) {
    renderResults([]);
    setStatus(error.message);
  }
}

async function clearHighlights() {
  try {
    await sendToPage("CLEAR_XPATH_HIGHLIGHTS");
    activeResultIndex = -1;
    renderResults([]);
    setStatus("高亮已清除。");
  } catch (error) {
    setStatus(error.message);
  }
}

async function hoverResult(index) {
  if (!latestResults[index]) {
    return;
  }
  activeResultIndex = index;
  updateActiveCard();
  try {
    await sendToPage("PREVIEW_RESULT", { index });
  } catch (error) {
    setStatus(error.message);
  }
}

async function focusResult(index) {
  if (!latestResults[index]) {
    return;
  }
  activeResultIndex = index;
  updateActiveCard();
  try {
    const response = await sendToPage("FOCUS_RESULT", { index });
    if (!response?.ok) {
      throw new Error(response?.error || "定位失败。");
    }
    setStatus(`已定位到第 ${index + 1} 个节点。`, response.elapsedMs ?? 0);
  } catch (error) {
    setStatus(error.message);
  }
}

runButton.addEventListener("click", runXPath);
clearButton.addEventListener("click", clearHighlights);
xpathInput.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    runXPath();
  }
});

window.addEventListener("DOMContentLoaded", async () => {
  try {
    await ensureSessionPort();
    setStatus("已连接到当前页面。");
  } catch (error) {
    setStatus(error.message);
  }
});

window.addEventListener("unload", () => {
  if (sessionPort) {
    sessionPort.disconnect();
    sessionPort = null;
    sessionTabId = null;
  }
});
