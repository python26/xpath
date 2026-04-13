(function () {
  const OVERLAY_ID = "__xpath_inspector_overlay__";
  const PANEL_HOST_ID = "__xpath_inspector_panel_host__";

  let panelOpen = false;
  let refs = null;
  let lastResults = [];
  let activeIndex = -1;
  let hoverIndex = -1;
  let refreshRafId = 0;

  function ensureOverlayRoot() {
    let root = document.getElementById(OVERLAY_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = OVERLAY_ID;
      root.style.position = "absolute";
      root.style.left = "0";
      root.style.top = "0";
      root.style.width = "0";
      root.style.height = "0";
      root.style.pointerEvents = "none";
      root.style.zIndex = "2147483000";
      document.documentElement.appendChild(root);
    }
    return root;
  }

  function clearHighlights() {
    const root = document.getElementById(OVERLAY_ID);
    if (root) {
      root.remove();
    }
  }

  function createOverlay(rect, index, mode) {
    const isActive = mode === "active";
    const isHover = mode === "hover";

    const overlay = document.createElement("div");
    overlay.style.position = "absolute";
    overlay.style.left = `${rect.left + window.scrollX}px`;
    overlay.style.top = `${rect.top + window.scrollY}px`;
    overlay.style.width = `${Math.max(rect.width, 2)}px`;
    overlay.style.height = `${Math.max(rect.height, 2)}px`;
    overlay.style.background = isActive
      ? "rgba(255, 170, 82, 0.30)"
      : isHover
        ? "rgba(44, 244, 196, 0.26)"
        : "rgba(67, 208, 255, 0.10)";
    overlay.style.outline = isActive
      ? "3px solid rgba(255, 153, 51, 0.98)"
      : isHover
        ? "3px solid rgba(44, 244, 196, 0.94)"
        : "2px solid rgba(67, 208, 255, 0.58)";
    overlay.style.boxShadow = isActive
      ? "0 0 0 1px rgba(255, 153, 51, 0.32), 0 0 28px rgba(255, 153, 51, 0.28)"
      : isHover
        ? "0 0 0 1px rgba(44, 244, 196, 0.26), 0 0 24px rgba(44, 244, 196, 0.24)"
        : "0 0 0 1px rgba(67, 208, 255, 0.15), 0 0 10px rgba(67, 208, 255, 0.12)";
    overlay.style.borderRadius = "4px";

    const badge = document.createElement("div");
    badge.textContent = String(index + 1);
    badge.style.position = "absolute";
    badge.style.top = "-18px";
    badge.style.left = "0";
    badge.style.padding = "1px 6px";
    badge.style.background = isActive
      ? "linear-gradient(135deg, rgba(255, 153, 51, 0.98), rgba(255, 211, 116, 0.98))"
      : isHover
        ? "linear-gradient(135deg, rgba(44, 244, 196, 0.98), rgba(95, 255, 225, 0.98))"
        : "linear-gradient(135deg, rgba(67, 208, 255, 0.96), rgba(107, 124, 255, 0.96))";
    badge.style.color = "#06101f";
    badge.style.fontSize = "11px";
    badge.style.fontWeight = "700";
    badge.style.borderRadius = "999px";
    badge.style.fontFamily = "Segoe UI, sans-serif";
    overlay.appendChild(badge);

    return overlay;
  }

  function rectsFromNode(node) {
    if (!node) {
      return [];
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      return Array.from(node.getClientRects());
    }

    if (node.nodeType === Node.ATTRIBUTE_NODE) {
      return node.ownerElement ? Array.from(node.ownerElement.getClientRects()) : [];
    }

    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE) {
      const range = document.createRange();
      try {
        range.selectNode(node);
      } catch {
        if (node.parentNode) {
          range.selectNodeContents(node.parentNode);
        }
      }
      return Array.from(range.getClientRects());
    }

    return [];
  }

  function nodeKind(node) {
    switch (node.nodeType) {
      case Node.ELEMENT_NODE:
        return "element";
      case Node.ATTRIBUTE_NODE:
        return "attribute";
      case Node.TEXT_NODE:
        return "text";
      case Node.COMMENT_NODE:
        return "comment";
      default:
        return `node-${node.nodeType}`;
    }
  }

  function buildLabel(node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const id = node.id ? `#${node.id}` : "";
      const className = typeof node.className === "string" && node.className.trim()
        ? `.${node.className.trim().split(/\s+/).join(".")}`
        : "";
      return `<${node.tagName.toLowerCase()}${id}${className}>`;
    }

    if (node.nodeType === Node.ATTRIBUTE_NODE) {
      return `@${node.name} on <${node.ownerElement?.tagName.toLowerCase() || "unknown"}>`;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      return "#text";
    }

    if (node.nodeType === Node.COMMENT_NODE) {
      return "#comment";
    }

    return node.nodeName;
  }

  function previewText(node) {
    let text = "";
    if (node.nodeType === Node.ELEMENT_NODE) {
      text = node.innerText || node.textContent || "";
    } else if (node.nodeType === Node.ATTRIBUTE_NODE) {
      text = node.value || "";
    } else {
      text = node.textContent || "";
    }
    return text.replace(/\s+/g, " ").trim().slice(0, 120);
  }

  function domPath(node) {
    let current = node.nodeType === Node.ATTRIBUTE_NODE ? node.ownerElement : node;
    if (current?.nodeType === Node.TEXT_NODE || current?.nodeType === Node.COMMENT_NODE) {
      current = current.parentElement;
    }
    if (!current || current.nodeType !== Node.ELEMENT_NODE) {
      return "/";
    }

    const parts = [];
    let element = current;
    while (element && element.nodeType === Node.ELEMENT_NODE && parts.length < 5) {
      let part = element.tagName.toLowerCase();
      if (element.id) {
        part += `#${element.id}`;
        parts.unshift(part);
        break;
      }
      if (element.classList.length) {
        part += `.${Array.from(element.classList).slice(0, 2).join(".")}`;
      }
      parts.unshift(part);
      element = element.parentElement;
    }
    return parts.join(" > ");
  }

  function currentModeForIndex(index) {
    if (index === activeIndex) {
      return "active";
    }
    if (index === hoverIndex) {
      return "hover";
    }
    return "default";
  }

  function renderHighlights() {
    const root = ensureOverlayRoot();
    root.innerHTML = "";

    if (!lastResults.length) {
      return;
    }

    lastResults.forEach((item, index) => {
      const rects = rectsFromNode(item.node);
      rects.forEach((rect) => {
        if (rect.width === 0 && rect.height === 0) {
          return;
        }
        root.appendChild(createOverlay(rect, index, currentModeForIndex(index)));
      });
    });
  }

  function scheduleHighlightRefresh() {
    if (refreshRafId) {
      cancelAnimationFrame(refreshRafId);
    }
    refreshRafId = requestAnimationFrame(() => {
      refreshRafId = 0;
      if (panelOpen && lastResults.length) {
        renderHighlights();
      }
    });
  }

  function setStatus(message, elapsedMs = null) {
    if (!refs) {
      return;
    }
    refs.status.textContent = message;
    refs.timing.textContent = typeof elapsedMs === "number" ? `${elapsedMs} ms` : "0 ms";
  }

  function updateCardState() {
    if (!refs) {
      return;
    }
    refs.resultList.querySelectorAll(".result-card").forEach((card, index) => {
      card.classList.toggle("is-active", index === activeIndex);
      card.classList.toggle("is-hover", index === hoverIndex);
    });
  }

  function focusResult(index) {
    if (!lastResults[index]) {
      return;
    }
    activeIndex = index;
    hoverIndex = -1;
    updateCardState();
    renderHighlights();
    setStatus(`Selected node #${index + 1}.`);
  }

  function previewResult(index) {
    if (!lastResults[index]) {
      return;
    }
    hoverIndex = index;
    updateCardState();
    renderHighlights();
    if (activeIndex === -1) {
      setStatus(`Previewing node #${index + 1}.`);
    }
  }

  function clearPreview() {
    hoverIndex = -1;
    updateCardState();
    renderHighlights();
    if (activeIndex === -1 && lastResults.length) {
      setStatus("Highlights refreshed.");
    }
  }

  function renderResults(results) {
    if (!refs) {
      return;
    }

    refs.resultList.innerHTML = "";
    refs.resultCount.textContent = `${results.length} matches`;

    if (!results.length) {
      activeIndex = -1;
      hoverIndex = -1;
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No matching nodes.";
      refs.resultList.appendChild(empty);
      return;
    }

    results.forEach((item, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "result-card";
      card.innerHTML = `
        <div class="index">#${index + 1}</div>
        <div class="meta">${item.kind} | ${item.label}</div>
        <div class="path">${item.path}</div>
        <div class="text">${item.preview || "(No text content)"}</div>
      `;
      card.addEventListener("mouseenter", () => {
        previewResult(index);
      });
      card.addEventListener("mouseleave", () => {
        clearPreview();
      });
      card.addEventListener("click", () => {
        focusResult(index);
      });
      refs.resultList.appendChild(card);
    });

    activeIndex = -1;
    hoverIndex = -1;
    updateCardState();
  }

  function evaluateXPath(expression) {
    const startedAt = performance.now();
    const xpathResult = document.evaluate(
      expression,
      document,
      null,
      XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
      null
    );

    const results = [];
    for (let i = 0; i < xpathResult.snapshotLength; i += 1) {
      const node = xpathResult.snapshotItem(i);
      results.push({
        node,
        kind: nodeKind(node),
        label: buildLabel(node),
        path: domPath(node),
        preview: previewText(node)
      });
    }

    lastResults = results;
    activeIndex = -1;
    hoverIndex = -1;
    renderResults(results);
    renderHighlights();
    setStatus("Highlights updated.", Math.round(performance.now() - startedAt));
  }

  function closePanel() {
    const host = document.getElementById(PANEL_HOST_ID);
    if (host) {
      host.remove();
    }
    refs = null;
    panelOpen = false;
    lastResults = [];
    activeIndex = -1;
    hoverIndex = -1;
    if (refreshRafId) {
      cancelAnimationFrame(refreshRafId);
      refreshRafId = 0;
    }
    clearHighlights();
  }

  function panelTemplate() {
    return `
      <style>
        :host {
          all: initial;
        }
        .wrap {
          background:
            radial-gradient(circle at 15% 18%, rgba(67, 208, 255, 0.16), transparent 18%),
            radial-gradient(circle at 85% 12%, rgba(107, 124, 255, 0.14), transparent 20%),
            linear-gradient(180deg, #040712 0%, #091224 48%, #050816 100%);
          border: 1px solid rgba(92, 168, 255, 0.22);
          border-radius: 20px;
          box-shadow: 0 16px 42px rgba(0, 0, 0, 0.28);
          color: #e9f4ff;
          font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
          margin: 10px 12px 14px;
          padding: 14px 16px;
          position: sticky;
          top: 0;
          z-index: 2147483600;
        }
        .title {
          align-items: center;
          display: flex;
          gap: 10px;
          font-size: 18px;
          font-weight: 800;
          letter-spacing: 0.08em;
          margin-bottom: 12px;
          text-transform: uppercase;
        }
        .logo {
          align-items: center;
          background:
            radial-gradient(circle at 30% 30%, rgba(95, 255, 225, 0.28), transparent 60%),
            linear-gradient(135deg, rgba(67, 208, 255, 0.16), rgba(107, 124, 255, 0.22));
          border: 1px solid rgba(95, 255, 225, 0.28);
          border-radius: 12px;
          box-shadow:
            inset 0 0 18px rgba(67, 208, 255, 0.12),
            0 0 20px rgba(67, 208, 255, 0.10);
          color: #8fffe8;
          display: inline-flex;
          font-size: 15px;
          font-weight: 900;
          height: 28px;
          justify-content: center;
          letter-spacing: 0.12em;
          text-shadow: 0 0 12px rgba(95, 255, 225, 0.32);
          width: 28px;
        }
        .toolbar {
          align-items: stretch;
          display: grid;
          gap: 14px;
          grid-template-columns: minmax(420px, 540px) 120px minmax(560px, 1fr);
        }
        .pane {
          background: linear-gradient(180deg, rgba(14, 24, 52, 0.92), rgba(10, 18, 40, 0.82));
          border: 1px solid rgba(92, 168, 255, 0.18);
          border-radius: 18px;
          padding: 12px 14px;
        }
        .inputPane {
          position: relative;
          overflow: hidden;
        }
        .inputPane::before {
          background: linear-gradient(90deg, rgba(44, 244, 196, 0.22), rgba(67, 208, 255, 0));
          content: "";
          height: 1px;
          left: 14px;
          position: absolute;
          right: 14px;
          top: 0;
        }
        .resultHeader {
          align-items: baseline;
          display: flex;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 8px;
        }
        .resultCount {
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.06em;
          text-transform: uppercase;
        }
        .timing,
        .status,
        .hint {
          color: #8aa6c8;
          font-size: 12px;
        }
        textarea {
          background: linear-gradient(180deg, rgba(8, 15, 36, 0.98), rgba(6, 11, 28, 0.98));
          border: 1px solid rgba(96, 173, 255, 0.24);
          border-radius: 16px;
          box-shadow:
            inset 0 0 0 1px rgba(255, 255, 255, 0.02),
            inset 0 18px 30px rgba(0, 0, 0, 0.14);
          box-sizing: border-box;
          color: #e9f4ff;
          font-family: Consolas, "Courier New", monospace;
          font-size: 14px;
          height: 108px;
          outline: none;
          padding: 14px 16px;
          resize: none;
          width: 100%;
        }
        textarea:focus {
          border-color: rgba(95, 255, 225, 0.42);
          box-shadow:
            0 0 0 3px rgba(67, 208, 255, 0.12),
            inset 0 18px 30px rgba(0, 0, 0, 0.14);
        }
        .hint {
          line-height: 1.5;
          margin-top: 10px;
        }
        .actionPane {
          align-items: center;
          display: flex;
          flex-direction: column;
          gap: 10px;
          justify-content: center;
        }
        button.action {
          background: linear-gradient(135deg, rgba(67, 208, 255, 0.9), rgba(107, 124, 255, 0.9));
          border: 1px solid rgba(171, 235, 255, 0.3);
          border-radius: 999px;
          box-shadow: 0 10px 24px rgba(57, 123, 255, 0.24);
          color: #06101f;
          cursor: pointer;
          font-size: 13px;
          font-weight: 700;
          min-width: 96px;
          padding: 10px 16px;
          white-space: nowrap;
        }
        button.secondary {
          background: linear-gradient(135deg, rgba(16, 29, 58, 0.96), rgba(22, 40, 78, 0.96));
          color: #dbe9ff;
        }
        .resultsPane {
          min-width: 0;
        }
        .status {
          margin-bottom: 8px;
        }
        .resultList {
          display: grid;
          gap: 8px;
          max-height: 164px;
          overflow: auto;
          padding-right: 4px;
        }
        .resultList::-webkit-scrollbar {
          width: 10px;
        }
        .resultList::-webkit-scrollbar-thumb {
          background: linear-gradient(180deg, rgba(67, 208, 255, 0.45), rgba(107, 124, 255, 0.45));
          border: 2px solid transparent;
          border-radius: 999px;
          background-clip: padding-box;
        }
        .result-card {
          background: linear-gradient(180deg, rgba(10, 20, 44, 0.96), rgba(8, 16, 35, 0.94));
          border: 1px solid rgba(96, 173, 255, 0.18);
          border-radius: 12px;
          color: #e9f4ff;
          cursor: pointer;
          display: block;
          padding: 8px 10px;
          text-align: left;
          width: 100%;
        }
        .result-card.is-active {
          border-color: rgba(255, 153, 51, 0.62);
          box-shadow: 0 0 0 1px rgba(255, 153, 51, 0.18), 0 0 18px rgba(255, 153, 51, 0.18);
        }
        .result-card.is-hover:not(.is-active) {
          border-color: rgba(44, 244, 196, 0.52);
          box-shadow: 0 0 0 1px rgba(44, 244, 196, 0.14), 0 0 16px rgba(44, 244, 196, 0.16);
        }
        .index {
          color: #43d0ff;
          font-size: 12px;
          font-weight: 700;
          margin-bottom: 4px;
        }
        .meta,
        .path {
          color: #9cb7d9;
          font-family: Consolas, "Courier New", monospace;
          font-size: 12px;
          margin-bottom: 4px;
          word-break: break-all;
        }
        .path {
          color: #7db4ff;
        }
        .text {
          color: #e6f0ff;
          font-size: 13px;
          line-height: 1.45;
          word-break: break-word;
        }
        .empty {
          color: #8aa6c8;
          font-size: 13px;
          padding: 14px 2px;
        }
        @media (max-width: 1320px) {
          .toolbar {
            grid-template-columns: 1fr;
          }
          .actionPane {
            flex-direction: row;
            justify-content: flex-start;
          }
        }
      </style>
      <div class="wrap">
        <div class="title"><span class="logo">X</span><span>XPath Inspector</span></div>
        <div class="toolbar">
          <div class="pane inputPane">
            <textarea id="xpathInput" spellcheck="false" placeholder='Example: //a | //*[@id="content"]'>//*[@id="content"]</textarea>
            <div class="hint">Examples: //a, //ul/li/span, //*[@id="content"]</div>
          </div>
          <div class="actionPane">
            <button id="runButton" class="action" type="button">Run</button>
            <button id="clearButton" class="action secondary" type="button">Clear</button>
            <button id="closeButton" class="action secondary" type="button">Close</button>
          </div>
          <div class="pane resultsPane">
            <div class="resultHeader">
              <span id="resultCount" class="resultCount">0 matches</span>
              <span id="timingText" class="timing">0 ms</span>
            </div>
            <div id="statusText" class="status">Ready.</div>
            <div id="resultList" class="resultList"></div>
          </div>
        </div>
      </div>
    `;
  }

  function ensurePanel() {
    let host = document.getElementById(PANEL_HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = PANEL_HOST_ID;
      if (document.body) {
        document.body.prepend(host);
      } else {
        document.documentElement.prepend(host);
      }
    }

    const shadowRoot = host.shadowRoot || host.attachShadow({ mode: "open" });
    shadowRoot.innerHTML = panelTemplate();

    refs = {
      input: shadowRoot.getElementById("xpathInput"),
      run: shadowRoot.getElementById("runButton"),
      clear: shadowRoot.getElementById("clearButton"),
      close: shadowRoot.getElementById("closeButton"),
      resultCount: shadowRoot.getElementById("resultCount"),
      timing: shadowRoot.getElementById("timingText"),
      status: shadowRoot.getElementById("statusText"),
      resultList: shadowRoot.getElementById("resultList")
    };

    refs.run.addEventListener("click", () => {
      const expression = refs.input.value.trim();
      if (!expression) {
        lastResults = [];
        activeIndex = -1;
        hoverIndex = -1;
        renderResults([]);
        clearHighlights();
        setStatus("Please enter an XPath expression.");
        return;
      }
      evaluateXPath(expression);
    });

    refs.clear.addEventListener("click", () => {
      lastResults = [];
      activeIndex = -1;
      hoverIndex = -1;
      renderResults([]);
      clearHighlights();
      setStatus("Highlights cleared.");
    });

    refs.close.addEventListener("click", () => {
      closePanel();
    });

    refs.input.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        refs.run.click();
      }
    });

    if (lastResults.length) {
      renderResults(lastResults);
      renderHighlights();
      setStatus("Highlights restored.");
    } else {
      setStatus("Ready.");
    }

    panelOpen = true;
  }

  function togglePanel() {
    if (panelOpen) {
      closePanel();
      return;
    }
    ensurePanel();
  }

  window.addEventListener("scroll", scheduleHighlightRefresh, { passive: true });
  window.addEventListener("resize", scheduleHighlightRefresh, { passive: true });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "PING_XPATH_INSPECTOR") {
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "TOGGLE_XPATH_PANEL") {
      togglePanel();
      sendResponse({ ok: true });
    }
  });
})();
