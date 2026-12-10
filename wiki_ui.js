/**
 * Aibo — In-App Documentation Wiki Viewer (`#/wiki`)
 * Zero-dependency UMD Browser Module (`window.VentureWikiUI`).
 *
 * Dynamically reads live workspace Markdown files via `/api/docs` & `/api/docs/<slug>`,
 * renders headings with anchor TOC, GFM tables, fenced code blocks with 1-click copy,
 * callouts, formula boxes, cross-document links, and instant in-page search.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.VentureWikiUI = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const wikiState = {
    catalog: null,
    docsBySlug: new Map(),
    activeSlug: "wiki",
    searchQuery: "",
    activeMatchIdx: 0,
  };

  const _DOC_FILENAME_TO_SLUG = {
    "wiki.md": "wiki",
    "how_to_use.md": "how-to-use",
    "spec.md": "spec",
    "agent_and_api_reference.md": "api",
    "use_cases_and_recipes.md": "recipes",
    "gemini_gem_prompt.md": "gemini-gem",
    "agents.md": "agents",
    "data_safety_contract.md": "data-safety",
  };

  function _esc(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function _ico(name, size = 13) {
    return root.AiboIcons && typeof root.AiboIcons.svg === "function"
      ? root.AiboIcons.svg(name, { size })
      : "";
  }

  function _humanizeBadge(raw) {
    const str = String(raw || "").trim();
    if (!str) return "";
    return str
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .map((w) => (/^(AI|API|MCP|CLI|SQL|UI|UX)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
      .join(" ");
  }

  function _slugifyHeading(text) {
    return (
      "wiki-sec-" +
      String(text || "")
        .toLowerCase()
        .replace(/[`*_~()[\]{}:.,/?!@#%^&+=|\\<>'"]/g, "")
        .trim()
        .replace(/\s+/g, "-")
        .slice(0, 72)
    );
  }

  const _STANDALONE_IMG_RX = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\)$/;
  const _INLINE_IMG_RX = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\)/g;

  function _resolveAssetUrl(rawUrl, docPath = "") {
    const raw = String(rawUrl ?? "").trim();
    if (!raw) return "";
    // Reject control characters and whitespace injection
    if (/[\u0000-\u001F\u007F\s]/.test(raw)) return "";
    // Reject protocol-relative URLs and hash-only image references
    if (raw.startsWith("//") || raw.startsWith("#")) return "";
    // Allow only http(s):// when an explicit URL scheme is present
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
      return /^https?:\/\//i.test(raw) ? raw : "";
    }

    const suffixMatch = raw.match(/^([^?#]*)([?#].*)?$/);
    const pathPart = suffixMatch ? suffixMatch[1] : raw;
    const suffix = suffixMatch && suffixMatch[2] ? suffixMatch[2] : "";
    if (!pathPart || pathPart.includes("\\")) return "";

    let stack = [];
    let relPart = pathPart;
    if (pathPart.startsWith("/")) {
      relPart = pathPart.slice(1);
    } else {
      const cleanDoc = String(docPath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
      const docParts = cleanDoc.split("/");
      if (docParts.length > 0) docParts.pop();
      stack = docParts.filter((seg) => seg && seg !== ".");
    }

    for (const seg of relPart.split("/")) {
      if (!seg || seg === ".") continue;
      let decodedSeg = seg;
      try {
        decodedSeg = decodeURIComponent(seg);
      } catch (_) {
        decodedSeg = seg;
      }
      if (decodedSeg.includes("/") || decodedSeg.includes("\\")) return "";
      if (seg === ".." || decodedSeg === "..") {
        if (stack.length === 0) return "";
        stack.pop();
        continue;
      }
      stack.push(seg);
    }

    if (stack.length === 0) return "";
    return "/" + stack.join("/") + suffix;
  }

  function _formatInline(rawText, docPath = "") {
    let s = String(rawText ?? "");

    // Inline code spans first from raw text (protect `![alt](src)` and contents from image/bold/italic/link transforms)
    const codeSlots = [];
    const rawCodeTexts = [];
    s = s.replace(/`([^`]+)`/g, (_, inner) => {
      const idx = codeSlots.length;
      rawCodeTexts.push(inner);
      codeSlots.push(`<code class="wiki-inline-code">${_esc(inner)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    const restoreCodePlain = (str) =>
      String(str ?? "").replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => rawCodeTexts[Number(idx)] ?? "");

    // Inline Markdown images from raw unescaped text (so quotes around "title"/'title' match intact before _esc)
    const imgSlots = [];
    s = s.replace(_INLINE_IMG_RX, (_, rawAlt, rawSrcToken, dqTitle, sqTitle) => {
      const idx = imgSlots.length;
      const alt = restoreCodePlain(rawAlt);
      const rawSrc = restoreCodePlain(rawSrcToken);
      const title = restoreCodePlain(dqTitle ?? sqTitle ?? "");
      const resolvedSrc = _resolveAssetUrl(rawSrc, docPath);
      if (resolvedSrc) {
        imgSlots.push(
          `<img class="wiki-inline-img" src="${_esc(resolvedSrc)}" alt="${_esc(alt)}"${title ? ` title="${_esc(title)}"` : ""} loading="eager" decoding="async" />`
        );
      } else {
        imgSlots.push(`<span class="wiki-inline-code">${_esc(alt || rawSrc)}</span>`);
      }
      return `\u0000IMG${idx}\u0000`;
    });

    // Escape remaining text once
    s = _esc(s);

    // Links: [label](href)
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, rawHref) => {
      const href = String(rawHref || "").trim();
      if (href.startsWith("#")) {
        const anchorId = _slugifyHeading(href.slice(1));
        return `<a href="#${anchorId}" class="wiki-anchor-link" data-wiki-anchor="${anchorId}">${label}</a>`;
      }
      const lowerBase = href.split("#")[0].split("/").pop().toLowerCase();
      if (_DOC_FILENAME_TO_SLUG[lowerBase]) {
        const targetSlug = _DOC_FILENAME_TO_SLUG[lowerBase];
        return `<button type="button" class="wiki-doc-link" data-wiki-doc="${targetSlug}">${label}</button>`;
      }
      if (/^https?:\/\//i.test(href)) {
        return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="wiki-ext-link">${label} ↗</a>`;
      }
      return `<span class="wiki-inline-code">${label}</span>`;
    });

    // Bold & Italic
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

    // Restore inline image and code slots
    s = s.replace(/\u0000IMG(\d+)\u0000/g, (_, i) => imgSlots[Number(i)] || "");
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSlots[Number(i)] || "");
    return s;
  }

  function _isTableSeparator(line) {
    return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  }

  function _splitTableRow(line) {
    let clean = String(line || "").trim();
    if (clean.startsWith("|")) clean = clean.slice(1);
    if (clean.endsWith("|")) clean = clean.slice(0, -1);
    return clean.split("|").map((cell) => cell.trim());
  }

  function renderMarkdown(mdText, options = {}) {
    const docPath = String(options?.docPath || "");
    const lines = String(mdText || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    const toc = [];
    const usedIds = new Map();
    let i = 0;

    const uniqueId = (base) => {
      const n = usedIds.get(base) || 0;
      usedIds.set(base, n + 1);
      return n === 0 ? base : `${base}-${n + 1}`;
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // Fenced code block
      const fenceMatch = trimmed.match(/^(`{3,4})([a-zA-Z0-9_-]*)\s*$/);
      if (fenceMatch) {
        const fence = fenceMatch[1];
        const lang = fenceMatch[2] || "text";
        const codeLines = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith(fence)) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1; // skip closing fence
        const rawCode = codeLines.join("\n");
        const isMermaid = lang.toLowerCase() === "mermaid";
        out.push(
          `<div class="wiki-code-wrap ${isMermaid ? "is-diagram" : ""}">` +
            `<div class="wiki-code-head mono">` +
              `<span>${_esc(isMermaid ? "Architecture Diagram (Mermaid)" : lang.toUpperCase())}</span>` +
              `<button type="button" class="btn btn-sm btn-ghost mono" data-wiki-copy-code="1">Copy</button>` +
            `</div>` +
            `<pre class="wiki-code-pre"><code>${_esc(rawCode)}</code></pre>` +
          `</div>`
        );
        continue;
      }

      // Display math block ($$...$$)
      if (trimmed.startsWith("$$")) {
        const mathLines = [];
        if (trimmed.endsWith("$$") && trimmed.length > 4) {
          mathLines.push(trimmed.slice(2, -2).trim());
          i += 1;
        } else {
          if (trimmed.length > 2) mathLines.push(trimmed.slice(2).trim());
          i += 1;
          while (i < lines.length && !lines[i].trim().endsWith("$$")) {
            mathLines.push(lines[i]);
            i += 1;
          }
          if (i < lines.length) {
            const last = lines[i].trim().slice(0, -2).trim();
            if (last) mathLines.push(last);
            i += 1;
          }
        }
        out.push(`<div class="wiki-formula-box mono">${_esc(mathLines.join("\n"))}</div>`);
        continue;
      }

      // Horizontal rule
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        out.push(`<hr class="wiki-hr" />`);
        i += 1;
        continue;
      }

      // Standalone image figure
      const imgMatch = trimmed.match(_STANDALONE_IMG_RX);
      if (imgMatch) {
        const alt = imgMatch[1] || "";
        const rawSrc = imgMatch[2] || "";
        const title = imgMatch[3] ?? imgMatch[4] ?? "";
        const resolvedSrc = _resolveAssetUrl(rawSrc, docPath);
        if (resolvedSrc) {
          const captionText = title || alt;
          out.push(
            `<figure class="wiki-figure">` +
              `<img class="wiki-img" src="${_esc(resolvedSrc)}" alt="${_esc(alt)}"${title ? ` title="${_esc(title)}"` : ""} loading="eager" decoding="async" />` +
              (captionText ? `<figcaption class="wiki-figcaption">${_esc(captionText)}</figcaption>` : "") +
            `</figure>`
          );
        } else {
          out.push(`<p class="wiki-p"><span class="wiki-inline-code">${_esc(alt || rawSrc)}</span></p>`);
        }
        i += 1;
        continue;
      }

      // Headings (h1 - h4)
      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        const rawTitle = hMatch[2].trim();
        const plainTitle = rawTitle.replace(/[`*_]/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
        const hid = uniqueId(_slugifyHeading(plainTitle));
        if (level === 2 || level === 3) {
          toc.push({ level, id: hid, text: plainTitle });
        }
        out.push(`<h${level} id="${hid}" class="wiki-h${level}">${_formatInline(rawTitle, docPath)}</h${level}>`);
        i += 1;
        continue;
      }

      // Blockquote / Callout
      if (trimmed.startsWith(">")) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i += 1;
        }
        out.push(`<blockquote class="wiki-callout">${qLines.map((l) => _formatInline(l, docPath)).join("<br/>")}</blockquote>`);
        continue;
      }

      // GFM Table
      if (trimmed.includes("|") && i + 1 < lines.length && _isTableSeparator(lines[i + 1])) {
        const headers = _splitTableRow(lines[i]);
        i += 2; // skip header + separator
        const rows = [];
        while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
          rows.push(_splitTableRow(lines[i]));
          i += 1;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th scope="col">${_formatInline(h, docPath)}</th>`).join("")}</tr></thead>`;
        const tbody = `<tbody>${rows
          .map((r) => `<tr>${headers.map((_, ci) => `<td>${_formatInline(r[ci] ?? "", docPath)}</td>`).join("")}</tr>`)
          .join("")}</tbody>`;
        out.push(`<div class="wiki-table-wrap"><table class="wiki-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // Unordered list
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const m = lines[i].match(/^(\s*)[-*+]\s+(.*)$/);
          const isNested = (m[1] || "").length >= 2;
          items.push(`<li class="${isNested ? "wiki-li-nested" : ""}">${_formatInline(m[2], docPath)}</li>`);
          i += 1;
        }
        out.push(`<ul class="wiki-list">${items.join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const m = lines[i].match(/^(\s*)\d+\.\s+(.*)$/);
          items.push(`<li>${_formatInline(m[2], docPath)}</li>`);
          i += 1;
        }
        out.push(`<ol class="wiki-list wiki-olist">${items.join("")}</ol>`);
        continue;
      }

      // Paragraph (accumulate contiguous plain lines)
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|```|~~~|\$\$|>|\s*[-*+]\s+|\s*\d+\.\s+|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim()) &&
        !_STANDALONE_IMG_RX.test(lines[i].trim()) &&
        !(lines[i].trim().includes("|") && i + 1 < lines.length && _isTableSeparator(lines[i + 1]))
      ) {
        pLines.push(lines[i].trim());
        i += 1;
      }
      if (pLines.length) {
        out.push(`<p class="wiki-p">${_formatInline(pLines.join(" "), docPath)}</p>`);
      } else {
        i += 1;
      }
    }

    return { html: out.join("\n"), toc };
  }

  async function _fetchCatalog(forceReload = false) {
    if (wikiState.catalog && !forceReload) return wikiState.catalog;
    const res = await fetch("/api/docs", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Failed to load documentation catalog.");
    wikiState.catalog = data.docs || [];
    return wikiState.catalog;
  }

  async function _fetchDoc(slug, forceReload = false) {
    const clean = String(slug || "wiki").trim().toLowerCase() || "wiki";
    if (wikiState.docsBySlug.has(clean) && !forceReload) {
      return wikiState.docsBySlug.get(clean);
    }
    const res = await fetch(`/api/docs/${encodeURIComponent(clean)}`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.ok || !data.doc) {
      throw new Error(data.error || `Documentation '${clean}' not found.`);
    }
    wikiState.docsBySlug.set(clean, data.doc);
    return data.doc;
  }

  async function _copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(text || ""));
        return true;
      }
    } catch (_) {}
    return false;
  }

  function _applySearchFilter(host, query) {
    const bodyEl = host.querySelector("#wikiArticleBody");
    const statusEl = host.querySelector("#wikiSearchStatus");
    if (!bodyEl) return;
    const q = String(query || "").trim().toLowerCase();
    const blocks = [...bodyEl.children];
    if (!q) {
      blocks.forEach((b) => {
        b.classList.remove("wiki-block-dimmed", "wiki-block-match");
      });
      if (statusEl) statusEl.textContent = "";
      return;
    }
    let hits = 0;
    let firstHit = null;
    blocks.forEach((b) => {
      const txt = (b.textContent || "").toLowerCase();
      const matched = txt.includes(q);
      b.classList.toggle("wiki-block-match", matched);
      b.classList.toggle("wiki-block-dimmed", !matched);
      if (matched) {
        hits += 1;
        if (!firstHit) firstHit = b;
      }
    });
    if (statusEl) {
      statusEl.textContent = hits > 0 ? `${hits} matching block${hits > 1 ? "s" : ""}` : "No matches in this doc";
    }
    if (firstHit && typeof firstHit.scrollIntoView === "function") {
      firstHit.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  async function openDoc(ctx, slug, callbacks, forceReload = false) {
    wikiState.activeSlug = String(slug || "wiki").trim().toLowerCase() || "wiki";
    if (typeof window !== "undefined" && window.location) {
      const targetHash = wikiState.activeSlug === "wiki" ? "#/wiki" : `#/wiki/${encodeURIComponent(wikiState.activeSlug)}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
        return;
      }
    }
    await renderWikiView(ctx, callbacks, wikiState.activeSlug, forceReload);
  }

  async function renderWikiView(ctx, callbacks, requestedSlug = null, forceReload = false) {
    const host = document.getElementById("wikiViewHost");
    if (!host) return;

    const slug = String(requestedSlug || wikiState.activeSlug || "wiki").trim().toLowerCase() || "wiki";
    wikiState.activeSlug = slug;

    let catalog = wikiState.catalog || [];
    let doc = null;
    let loadError = "";
    try {
      catalog = await _fetchCatalog(forceReload);
      doc = await _fetchDoc(slug, forceReload);
    } catch (err) {
      loadError = err.message || "Unable to load documentation from local server.";
    }

    const rendered = doc ? renderMarkdown(doc.markdown || "", { docPath: doc.path || "" }) : { html: "", toc: [] };
    const docIdx = catalog.findIndex((d) => d.slug === slug);
    const prevDoc = docIdx > 0 ? catalog[docIdx - 1] : null;
    const nextDoc = docIdx >= 0 && docIdx < catalog.length - 1 ? catalog[docIdx + 1] : null;

    host.innerHTML = `
      <div class="section-head section-head-compact">
        <div class="dialog-title-brand">
          ${root.AiboIcons?.brandBadge?.(38) || ""}
          <div>
            <div class="eyebrow mono">Documentation // In-App Reference Wiki</div>
            <h1 id="wikiViewHeading" tabindex="-1">${_esc(doc ? doc.title : "Aibo Documentation Wiki")}</h1>
            <p class="panel-sub">${doc ? `Source: <code>${_esc(doc.path)}</code> · ${(doc.sizeBytes / 1024).toFixed(1)} KB · Always synced with workspace docs.` : "Browse the complete Aibo reference manual, API, 20 MCP tools, Local Gemma & playbooks."}</p>
          </div>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-ghost mono" id="wikiCopyRawBtn" title="Copy raw Markdown of this page">${_ico("copy", 13)} Copy Markdown</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="wikiReloadBtn" title="Reload latest documentation from disk">${_ico("refresh", 13)} Reload</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="wikiBackOverviewBtn">&larr; Overview</button>
        </div>
      </div>

      <div class="wiki-toolbar mt-12">
        <div class="wiki-doc-pills" id="wikiDocPills" role="navigation" aria-label="Documentation Pages">
          ${catalog
            .filter((d) => d.exists !== false)
            .map(
              (d) => `<button type="button" class="btn btn-sm mono ${d.slug === slug ? "btn-primary" : "btn-ghost"}" data-wiki-doc="${_esc(d.slug)}" aria-current="${d.slug === slug ? "page" : "false"}">${_esc(_humanizeBadge(d.badge || d.slug))}</button>`
            )
            .join("")}
        </div>
        <div class="wiki-search-box">
          <input type="search" id="wikiSearchInput" class="help-search mono" value="${_esc(wikiState.searchQuery)}" placeholder="Search docs (MCP, Gemma, VoI, API)…" aria-label="Search current documentation page" />
          <span class="micro-meta" id="wikiSearchStatus" style="white-space:nowrap"></span>
        </div>
      </div>

      ${loadError ? `
        <section class="panel mt-12">
          <div class="kt-conflict-box mono">${_ico("x", 12)} ${_esc(loadError)}</div>
          <p class="panel-sub mt-8">Start the local Aibo server (<code>python3 server.py --port 8790</code>) to browse live documentation pages in-app.</p>
        </section>` : `
        <div class="wiki-layout mt-12">
          <aside class="wiki-sidebar panel" aria-label="Table of Contents">
            <div class="subhead mono">On This Page (${rendered.toc.length})</div>
            <nav class="wiki-toc-list mt-8" id="wikiTocList">
              ${rendered.toc.length
                ? rendered.toc
                    .map(
                      (item) => `<a href="#${_esc(item.id)}" class="wiki-toc-item level-${item.level}" data-wiki-anchor="${_esc(item.id)}">${_esc(item.text)}</a>`
                    )
                    .join("")
                : `<div class="micro-meta">No sub-headings in this document.</div>`}
            </nav>
          </aside>

          <article class="wiki-article panel" id="wikiArticleHost">
            <div id="wikiArticleBody">${rendered.html}</div>
            <footer class="wiki-footer-nav mt-16">
              <div style="min-width:0;max-width:100%">${prevDoc ? `<button type="button" class="btn btn-sm btn-ghost mono" style="max-width:100%" data-wiki-doc="${_esc(prevDoc.slug)}">&larr; ${_esc(prevDoc.title)}</button>` : ""}</div>
              <div style="min-width:0;max-width:100%">${nextDoc ? `<button type="button" class="btn btn-sm btn-primary mono" style="max-width:100%" data-wiki-doc="${_esc(nextDoc.slug)}">${_esc(nextDoc.title)} &rarr;</button>` : ""}</div>
            </footer>
          </article>
        </div>`}
    `;

    // Bind top actions
    host.querySelector("#wikiBackOverviewBtn")?.addEventListener("click", () => {
      root.VentureAppHooks?.().switchTab("dashboard");
    });
    host.querySelector("#wikiReloadBtn")?.addEventListener("click", () => {
      renderWikiView(ctx, callbacks, slug, true);
      root.VentureToast?.("Reloaded documentation from disk.", "info");
    });
    host.querySelector("#wikiCopyRawBtn")?.addEventListener("click", async () => {
      if (!doc?.markdown) return;
      const ok = await _copyText(doc.markdown);
      root.VentureToast?.(ok ? `Copied ${doc.path} Markdown to clipboard.` : "Could not access clipboard.", ok ? "ok" : "warn");
    });

    // Bind document switcher links (pills, footer, inline .md links)
    host.querySelectorAll("[data-wiki-doc]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        wikiState.searchQuery = "";
        openDoc(ctx, btn.dataset.wikiDoc, callbacks, false);
      });
    });

    // Bind TOC & inline #anchor smooth scroll (do not clobber #/wiki hash route!)
    host.querySelectorAll("[data-wiki-anchor]").forEach((lnk) => {
      if (!(lnk instanceof HTMLElement)) return;
      lnk.addEventListener("click", (ev) => {
        ev.preventDefault();
        const targetId = lnk.dataset.wikiAnchor;
        const target = host.querySelector(`#${CSS?.escape ? CSS.escape(targetId) : targetId}`) || document.getElementById(targetId);
        if (target && typeof target.scrollIntoView === "function") {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    // Bind Copy buttons on code blocks
    host.querySelectorAll("[data-wiki-copy-code]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pre = btn.closest(".wiki-code-wrap")?.querySelector("pre");
        if (!pre) return;
        const ok = await _copyText(pre.textContent || "");
        const prev = btn.innerHTML;
        btn.innerHTML = ok ? `${_ico("check", 12)} Copied` : "Copy failed";
        setTimeout(() => {
          btn.innerHTML = prev;
        }, 1400);
      });
    });

    // Bind live search input
    const searchInp = /** @type {HTMLInputElement | null} */ (host.querySelector("#wikiSearchInput"));
    if (searchInp) {
      searchInp.addEventListener("input", () => {
        wikiState.searchQuery = searchInp.value;
        _applySearchFilter(host, wikiState.searchQuery);
      });
      if (wikiState.searchQuery) {
        _applySearchFilter(host, wikiState.searchQuery);
      }
    }
  }

  return {
    renderWikiView,
    renderMarkdown,
    openDoc,
  };
});
