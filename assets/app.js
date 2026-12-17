/* ==========================================================================
   Markdown 阅读器 — 应用逻辑
   无构建依赖；双击 index.html 即可运行。
   ========================================================================== */

/* global marked */

(function () {
  'use strict';

  const MAX_HITS = 5000;
  const MIN_ZOOM = 0.4;
  const MAX_ZOOM = 2;
  const FIT_MAX = 1.25;
  const HIGHLIGHT_ALL = 'mdv-search';
  const HIGHLIGHT_ACTIVE = 'mdv-search-active';
  const VIEW_MODES = ['fit', 'width', 'actual'];
  const PREFS_KEY = 'moyue.prefs.v2';
  const LEGACY_VIEW_KEY = 'moyue.view-mode.v1';
  const APP_TITLE = '墨阅 — Markdown 阅读器';
  const HISTORY_KEY = 'moyue.read-history.v1';
  const DIR_DB_NAME = 'moyue-directory';
  const DIR_STORE_NAME = 'handles';
  const DIR_HANDLE_KEY = 'last';
  let directoryHandle = null;

  const state = {
    ready: false,
    name: '',
    pages: [],
    current: 0,
    hits: [],
    hitIndex: -1,
    query: '',
    scale: 1,
    zoomMode: 'fit',
    viewMode: 'fit',
    token: 0,
    charCount: 0,
    sidebarMode: 'pages',
    collapsed: false,
    layout: 'single',
    outline: [],
    outlineActive: -1,
    ignoreContinuousScroll: false,
    history: [],
    directoryFiles: [],
    directorySource: '',
    directoryName: '',
    drawerTab: 'files',
    drawerOpen: false,
    fileCache: new Map(),
    pendingHistory: null,
    sourceDir: '',
    sourceFullPath: ''
  };

  const PAGE = { w: 0, h: 0, contentH: 0 };
  const el = {};
  let prefs = {
    zoomMode: 'fit',
    viewMode: 'fit',
    collapsed: false,
    sidebarMode: 'pages'
  };

  let searchTimer = 0;
  let toastTimer = 0;
  let dragDepth = 0;
  let thumbResizeFrame = 0;
  let continuousSyncFrame = 0;
  let wheelAccum = 0;
  let wheelDirection = 0;
  let wheelResetTimer = 0;
  let lastWheelTurn = 0;

  init();

  /* ------------------------------------------------------------------------
     初始化
     ------------------------------------------------------------------------ */

  function init() {
    cacheElements();
    measurePage();
    state.history = loadHistory();
    prefs = loadPrefs();
    applyPrefs();
    bindEvents();
    exposeApi();
    state.ready = true;
    updateViewModeButtons();
    initializeDirectoryBrowser();

    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1') {
      const demo = getDemoSource();
      if (demo) openText('示例文档.md', demo);
    }
  }

  function cacheElements() {
    const ids = [
      'docTitle', 'docBadge', 'topbarControls', 'searchBox', 'searchInput',
      'searchCount', 'searchPrev', 'searchNext', 'searchClear', 'prevPage',
      'nextPage', 'pageInput', 'pageTotal', 'zoomOut', 'zoomIn', 'zoomLabel',
      'modeWidth', 'modeActual', 'modePage',
      'openBtn', 'openMenuBtn', 'fileInput', 'dirInput', 'emptyOpenBtn', 'demoBtn', 'authDirBtn', 'sidebar',
      'homeDirShelf', 'homeDirMeta', 'homeFileStrip',
      'fileDrawer', 'fileDrawerMask', 'closeFileDrawer', 'fileDrawerTabs',
      'drawerTabFiles', 'drawerTabHistory', 'clearHistoryBtn', 'fileDrawerSub', 'fileDrawerBody',
      'confirmModal', 'confirmTitle', 'confirmMessage', 'confirmCancel', 'confirmOk',
      'sidebarCount', 'thumbs', 'outline', 'tabPages', 'tabOutline',
      'collapseSidebar', 'expandSidebar', 'stage', 'stageScroll', 'stageInner',
      'emptyState', 'dropCard', 'pageFrame', 'pageZoom', 'continuousStack',
      'statusHint', 'statusStats', 'dropOverlay', 'measureHost', 'toast',
      'printBtn', 'printRoot'
    ];
    for (const id of ids) el[id] = document.getElementById(id);
  }

  function measurePage() {
    const probe = document.createElement('div');
    probe.className = 'page';
    probe.innerHTML = '<div class="page-body"></div>';
    el.measureHost.appendChild(probe);
    PAGE.w = probe.getBoundingClientRect().width;
    PAGE.h = probe.getBoundingClientRect().height;
    PAGE.contentH = probe.querySelector('.page-body').clientHeight;
    probe.remove();
    if (!PAGE.w || !PAGE.h || !PAGE.contentH) {
      PAGE.w = 760;
      PAGE.h = 1075;
      PAGE.contentH = 919;
    }
  }

  function bindEvents() {
    const pickFile = () => el.fileInput.click();

    el.openBtn.addEventListener('click', handleOpenButton);
    el.openMenuBtn.addEventListener('click', handleOpenMenuButton);
    el.emptyOpenBtn.addEventListener('click', pickFile);
    el.fileInput.addEventListener('change', () => {
      const file = el.fileInput.files && el.fileInput.files[0];
      el.fileInput.value = '';
      if (!file) return;
      const pending = state.pendingHistory;
      state.pendingHistory = null;
      const sourceDir = pending && pending.name === file.name
        ? (pending.sourceDir || currentDirectoryPath())
        : currentDirectoryPath();
      const fullPath = pending && pending.name === file.name
        ? (pending.fullPath || joinPath(sourceDir, file.name))
        : joinPath(sourceDir, file.name);
      openFile(file, pending && pending.name === file.name ? pending.page : 0, { sourceDir, fullPath });
    });
    el.authDirBtn.addEventListener('click', authorizeDirectory);
    el.dirInput.addEventListener('change', handleDirInputChange);
    el.closeFileDrawer.addEventListener('click', closeFileDrawer);
    el.fileDrawerMask.addEventListener('click', closeFileDrawer);
    el.drawerTabFiles.addEventListener('click', () => setDrawerTab('files'));
    el.drawerTabHistory.addEventListener('click', () => setDrawerTab('history'));
    el.clearHistoryBtn.addEventListener('click', clearHistory);

    el.demoBtn.addEventListener('click', () => {
      const demo = getDemoSource();
      if (demo) openText('示例文档.md', demo);
    });

    el.prevPage.addEventListener('click', () => goToPage(state.current - 1));
    el.nextPage.addEventListener('click', () => goToPage(state.current + 1));

    el.pageInput.addEventListener('focus', () => el.pageInput.select());
    el.pageInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitPageInput();
      }
    });
    el.pageInput.addEventListener('change', commitPageInput);
    el.pageInput.addEventListener('blur', commitPageInput);

    el.zoomOut.addEventListener('click', () => stepZoom(-0.1));
    el.zoomIn.addEventListener('click', () => stepZoom(0.1));
    el.zoomLabel.addEventListener('click', () => {
      state.zoomMode = state.viewMode;
      prefs.zoomMode = prefs.viewMode;
      savePrefs();
      updateViewModeButtons();
      applyZoom();
    });
    el.modeWidth.addEventListener('click', () => setViewMode('width'));
    el.modeActual.addEventListener('click', () => setViewMode('actual'));
    el.modePage.addEventListener('click', () => setViewMode('fit'));

    el.printBtn.addEventListener('click', printDocument);
    window.addEventListener('beforeprint', preparePrint);
    window.addEventListener('afterprint', clearPrint);

    el.collapseSidebar.addEventListener('click', () => setSidebarCollapsed(true));
    el.expandSidebar.addEventListener('click', () => setSidebarCollapsed(false));
    el.tabPages.addEventListener('click', () => setSidebarMode('pages'));
    el.tabOutline.addEventListener('click', () => setSidebarMode('outline'));

    el.stageScroll.addEventListener('scroll', onStageScroll, { passive: true });
    el.stageScroll.addEventListener('wheel', onStageWheel, { passive: false });

    el.searchInput.addEventListener('input', () => {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => runSearch(el.searchInput.value), 150);
    });
    el.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (state.hits.length) activateHit(state.hitIndex + (event.shiftKey ? -1 : 1), true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        clearSearch(false);
        el.searchInput.blur();
      }
    });
    el.searchPrev.addEventListener('click', () => {
      if (state.hits.length) activateHit(state.hitIndex - 1, true);
    });
    el.searchNext.addEventListener('click', () => {
      if (state.hits.length) activateHit(state.hitIndex + 1, true);
    });
    el.searchClear.addEventListener('click', () => {
      clearSearch(true);
    });

    document.addEventListener('keydown', onKeyDown);

    document.addEventListener('dragenter', onDragEnter);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('dragleave', onDragLeave);
    document.addEventListener('drop', onDrop);
    document.addEventListener('dragend', resetDragState);
    window.addEventListener('blur', resetDragState);

    window.addEventListener('resize', () => {
      window.cancelAnimationFrame(thumbResizeFrame);
      thumbResizeFrame = window.requestAnimationFrame(rescaleThumbs);
    });

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => {
        if (state.pages.length && (state.zoomMode === 'fit' || state.zoomMode === 'width')) applyZoom();
      });
      observer.observe(el.stage);
    }
  }

  function exposeApi() {
    window.MDV = {
      version: '1.4.0',
      get ready() { return state.ready; },
      state,
      PAGE,
      setViewMode,
      getViewMode() { return state.viewMode; },
      pageCount() { return state.pages.length; },
      outlineInfo() {
        return state.outline.map((item, index) => ({
          index,
          level: item.level,
          text: item.text,
          page: item.page
        }));
      },
      setSidebarMode,
      setSidebarCollapsed,
      setSidebarTab: setSidebarMode,
      preparePrint,
      clearPrint,
      printDocument,
      pageInfo() {
        return state.pages.map((page, index) => ({
          index,
          overflow: !!page.overflow,
          used: Math.round(page.used || 0),
          chars: page.body.textContent.length
        }));
      },
      pageMetrics() {
        return state.pages.map((page, index) => ({
          index,
          clientHeight: page.body.clientHeight,
          scrollHeight: page.body.scrollHeight,
          clientWidth: page.body.clientWidth,
          scrollWidth: page.body.scrollWidth,
          overflow: !!page.overflow
        }));
      },
      openFile,
      openText,
      openHistoryEntry,
      openDirectoryEntry,
      historyInfo() {
        return state.history.map((item) => ({ ...item }));
      },
      directoryInfo() {
        return {
          name: state.directoryName,
          source: state.directorySource,
          files: state.directoryFiles.map((entry) => entry.name)
        };
      },
      goToPage,
      search(query) {
        el.searchInput.value = query;
        runSearch(query);
        return state.hits.length;
      },
      nextHit() { if (state.hits.length) activateHit(state.hitIndex + 1, true); },
      prevHit() { if (state.hits.length) activateHit(state.hitIndex - 1, true); },
      clearSearch() { clearSearch(false); },
      setZoom(value) {
        if (VIEW_MODES.includes(value)) {
          setViewMode(value);
          return;
        }
        state.zoomMode = clamp(Number(value) || 1, MIN_ZOOM, MAX_ZOOM);
        updateViewModeButtons();
        applyZoom();
      },
      getDemoSource
    };
  }

  /* ------------------------------------------------------------------------
     打开文件 / 解码
     ------------------------------------------------------------------------ */

  async function openFile(file, page = 0, options = {}) {
    try {
      const sourceDir = options.sourceDir || currentDirectoryPath();
      const sourceFullPath = decodePath(options.fullPath || joinPath(sourceDir, file.name));
      state.fileCache.set(sourceDir + '::' + file.name, file);
      setStatusHint('正在读取文件…');
      const buffer = await file.arrayBuffer();
      const text = decodeBuffer(buffer);
      if (text === null) {
        toast('无法读取：这似乎不是文本文件');
        setStatusHint('Ctrl+O 打开文件 · 拖拽文件到窗口');
        return;
      }
      await openText(file.name || '未命名.md', text, { page, sourceDir, fullPath: sourceFullPath });
    } catch (error) {
      console.error(error);
      toast('打开失败：' + errorMessage(error));
      setStatusHint('Ctrl+O 打开文件 · 拖拽文件到窗口');
    }
  }

  function decodeBuffer(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length >= 2) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(buffer);
      }
      if (bytes[0] === 0xfe && bytes[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(buffer);
      }
    }

    const sample = Math.min(bytes.length, 4096);
    let nulls = 0;
    for (let i = 0; i < sample; i += 1) {
      if (bytes[i] === 0) nulls += 1;
    }
    if (sample > 0 && nulls / sample > 0.01) return null;

    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (error) {
      try {
        return new TextDecoder('gb18030').decode(buffer);
      } catch (fallbackError) {
        return new TextDecoder('utf-8').decode(buffer);
      }
    }
  }

  function errorMessage(error) {
    return error && error.message ? error.message : '未知错误';
  }

  /* ------------------------------------------------------------------------
     文档渲染与分页
     ------------------------------------------------------------------------ */

  async function openText(name, content, options = {}) {
    const token = ++state.token;
    state.name = name || '未命名.md';
    state.sourceDir = options.sourceDir || currentDirectoryPath();
    state.sourceFullPath = decodePath(options.fullPath || joinPath(state.sourceDir, state.name));
    resetReader();
    applyPrefs();
    setStatusHint('正在排版…');

    await new Promise((resolve) => window.setTimeout(resolve, 16));
    if (token !== state.token) return;

    try {
      const fragment = parseMarkdown(String(content == null ? '' : content));
      const pages = paginate(fragment);
      if (token !== state.token) return;

      state.pages = pages;
      state.charCount = String(content == null ? '' : content).replace(/\s+/g, '').length;
      finalizePages();

      showReadingUI();
      updateViewModeButtons();
      state.current = 0;
      buildOutline();
      buildThumbs();
      applySidebarMode();
      el.pageTotal.textContent = String(pages.length);
      el.pageInput.max = String(pages.length);

      applyLayoutMode();
      applyZoom();
      if (Number.isFinite(Number(options.page)) && Number(options.page) > 0) {
        goToPage(Number(options.page));
      }
      updateStats();
      updateReadingHint();
      recordHistory();

      el.docTitle.textContent = state.name;
      el.docTitle.title = state.name;
      const ext = extensionOf(state.name);
      el.docBadge.textContent = ext || 'MD';
      document.title = state.name + ' · ' + APP_TITLE;
    } catch (error) {
      console.error(error);
      toast('渲染失败：' + errorMessage(error));
      showEmptyUI();
    }
  }

  function parseMarkdown(text) {
    if (!window.marked) throw new Error('Markdown 解析库未加载');
    const raw = window.marked.parse(text, {
      gfm: true,
      breaks: false,
      async: false
    });
    const template = document.createElement('template');
    template.innerHTML = raw;
    sanitizeFragment(template.content);
    wrapTables(template.content);
    return template.content;
  }

  function sanitizeFragment(fragment) {
    const blocked = new Set([
      'script', 'style', 'iframe', 'object', 'embed', 'form', 'select',
      'textarea', 'button', 'link', 'meta', 'base', 'svg', 'math', 'canvas',
      'video', 'audio', 'source', 'track', 'frame', 'frameset', 'noscript',
      'template', 'applet'
    ]);
    const nodes = Array.from(fragment.querySelectorAll('*'));

    for (const node of nodes) {
      if (!fragment.contains(node)) continue;
      const tag = node.tagName.toLowerCase();

      if (blocked.has(tag)) {
        node.remove();
        continue;
      }

      if (tag === 'input') {
        const type = (node.getAttribute('type') || '').toLowerCase();
        if (type !== 'checkbox') {
          node.remove();
          continue;
        }
        const checked = node.hasAttribute('checked');
        for (const attr of Array.from(node.attributes)) node.removeAttribute(attr.name);
        node.setAttribute('type', 'checkbox');
        node.setAttribute('disabled', '');
        if (checked) node.setAttribute('checked', '');
        continue;
      }

      for (const attr of Array.from(node.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value;

        if (
          name.startsWith('on') ||
          name === 'style' ||
          name === 'srcdoc' ||
          name === 'formaction' ||
          name === 'contenteditable' ||
          name === 'autofocus' ||
          name === 'background'
        ) {
          node.removeAttribute(attr.name);
          continue;
        }

        if (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'poster') {
          // 去掉控制字符与空白后再比对协议，防止 java&#10;script: 之类的绕过。
          const compact = value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
          if (
            /^(?:javascript|vbscript|data:text\/html)/.test(compact) ||
            (name === 'href' && compact.startsWith('data:'))
          ) {
            node.removeAttribute(attr.name);
            continue;
          }
          if (name === 'src' && compact.startsWith('data:') && !compact.startsWith('data:image/')) {
            node.removeAttribute(attr.name);
            continue;
          }
        }

        if (name === 'class') {
          if (tag === 'code') {
            const language = value
              .split(/\s+/)
              .filter((item) => /^language-[a-z0-9_+-]+$/i.test(item));
            if (language.length) node.setAttribute('class', language.join(' '));
            else node.removeAttribute('class');
          } else {
            node.removeAttribute('class');
          }
        }
      }

      if (tag === 'a') {
        const href = node.getAttribute('href');
        node.removeAttribute('target');
        node.removeAttribute('rel');
        if (href && /^(?:https?:)?\/\//i.test(href)) {
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        }
      }

      if (tag === 'img') {
        node.setAttribute('loading', 'lazy');
        node.setAttribute('decoding', 'async');
        if (!node.hasAttribute('alt')) node.setAttribute('alt', '');
      }
    }

    for (const checkbox of fragment.querySelectorAll('input[type="checkbox"]')) {
      const item = checkbox.closest('li');
      if (item) item.classList.add('task-list-item');
    }
  }

  function wrapTables(fragment) {
    const tables = Array.from(fragment.querySelectorAll('table'));
    for (const table of tables) {
      if (table.parentNode && table.parentNode.classList && table.parentNode.classList.contains('table-wrap')) {
        continue;
      }
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      table.replaceWith(wrap);
      wrap.appendChild(table);
    }
  }

  function collectBlocks(fragment) {
    const blocks = [];
    for (const node of Array.from(fragment.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        blocks.push(node);
      } else if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent.replace(/\u00a0/g, ' ').trim();
        if (text) {
          const paragraph = document.createElement('p');
          paragraph.textContent = text;
          blocks.push(paragraph);
        }
      }
    }
    return blocks;
  }

  function paginate(fragment) {
    const blocks = collectBlocks(fragment);
    if (!blocks.length) {
      const placeholder = document.createElement('p');
      placeholder.className = 'empty-doc';
      placeholder.textContent = '（空白文档）';
      blocks.push(placeholder);
    }

    const pages = [];
    let page = null;
    let body = null;
    let used = 0;
    let overflow = false;

    function newPage() {
      page = document.createElement('div');
      page.className = 'page';
      page.innerHTML =
        '<div class="page-body"></div>' +
        '<div class="page-footer"><span class="footer-title"></span><span class="footer-num"></span></div>';
      body = page.querySelector('.page-body');
      el.measureHost.appendChild(page);
      used = 0;
      overflow = false;
    }

    function commitPage() {
      if (!page) return;
      if (body.scrollHeight > PAGE.contentH + 1) overflow = true;
      if (body.scrollWidth > body.clientWidth + 1) overflow = true;
      body.classList.toggle('has-overflow', overflow);
      page.dataset.page = String(pages.length + 1);
      page.dataset.overflow = overflow ? '1' : '0';
      pages.push({ el: page, body, overflow, used, scrollTop: 0 });
      page = null;
      body = null;
      used = 0;
      overflow = false;
    }

    function makeCodeChunk(pre, code, text) {
      const chunk = pre.cloneNode(false);
      const codeNode = code.cloneNode(false);
      codeNode.textContent = text;
      chunk.appendChild(codeNode);
      return chunk;
    }

    /**
     * 超长代码块（高于整页）按行拆到多页；第一段可以先填满当前页的剩余空间。
     * 返回 true 表示已经处理完该块。
     */
    function trySplitCodeBlock(block) {
      if (!block || block.tagName !== 'PRE') return false;
      const code = block.querySelector('code');
      if (!code) return false;
      const raw = code.textContent;
      if (raw.indexOf('\n') < 0) return false;
      const lines = raw.replace(/\n$/, '').split('\n');
      if (lines.length < 2) return false;

      const probe = block.cloneNode(true);
      body.appendChild(probe);
      const fullHeight = blockHeight(probe);
      const computed = window.getComputedStyle(probe);
      body.removeChild(probe);
      if (fullHeight <= PAGE.contentH + 0.75) return false;

      const lineHeight = parseFloat(computed.lineHeight) || 22;
      const chrome =
        (parseFloat(computed.paddingTop) || 0) +
        (parseFloat(computed.paddingBottom) || 0) +
        (parseFloat(computed.borderTopWidth) || 0) +
        (parseFloat(computed.borderBottomWidth) || 0) +
        (parseFloat(computed.marginBottom) || 0);

      let index = 0;
      while (index < lines.length) {
        const available = PAGE.contentH - used;
        if (used > 0 && available < chrome + lineHeight * 2) {
          commitPage();
          newPage();
          continue;
        }

        const maxLines = Math.max(1, Math.floor((available - chrome - 1) / lineHeight));
        const take = Math.min(maxLines, lines.length - index);
        let chunkLines = lines.slice(index, index + take);
        let node = makeCodeChunk(block, code, chunkLines.join('\n'));
        body.appendChild(node);
        let height = blockHeight(node);

        while (height > available + 1 && chunkLines.length > 1) {
          chunkLines.pop();
          body.removeChild(node);
          node = makeCodeChunk(block, code, chunkLines.join('\n'));
          body.appendChild(node);
          height = blockHeight(node);
        }

        if (height > available + 1) {
          body.removeChild(node);
          if (used > 0) {
            commitPage();
            newPage();
            continue;
          }
          body.appendChild(node);
          used = height;
          overflow = true;
        } else {
          used += height;
        }

        index += chunkLines.length;
        if (index < lines.length) {
          commitPage();
          newPage();
        }
      }

      return true;
    }

    newPage();

    for (const block of blocks) {
      if (trySplitCodeBlock(block)) continue;

      const node = block.cloneNode(true);
      body.appendChild(node);
      let height = blockHeight(node);

      if (body.children.length === 1) {
        used = height;
        if (height > PAGE.contentH + 0.5) overflow = true;
        continue;
      }

      if (used + height > PAGE.contentH + 0.75) {
        body.removeChild(node);
        commitPage();
        newPage();
        body.appendChild(node);
        height = blockHeight(node);
        used = height;
        if (height > PAGE.contentH + 0.5) overflow = true;
      } else {
        used += height;
      }
    }

    commitPage();
    return pages;
  }

  function blockHeight(node) {
    const rect = node.getBoundingClientRect();
    const computed = window.getComputedStyle(node);
    const marginBottom = parseFloat(computed.marginBottom) || 0;
    return rect.height + marginBottom;
  }

  function finalizePages() {
    const total = state.pages.length;
    state.pages.forEach((page, index) => {
      const title = page.el.querySelector('.footer-title');
      const num = page.el.querySelector('.footer-num');
      if (title) title.textContent = state.name;
      if (num) num.textContent = (index + 1) + ' / ' + total;
    });
  }

  function resetReader() {
    state.pages = [];
    state.current = 0;
    state.hits = [];
    state.hitIndex = -1;
    state.query = '';
    state.charCount = 0;
    state.scale = 1;
    state.layout = 'single';
    state.outline = [];
    state.outlineActive = -1;
    state.ignoreContinuousScroll = false;
    wheelAccum = 0;
    wheelDirection = 0;
    lastWheelTurn = 0;
    window.clearTimeout(wheelResetTimer);
    el.pageZoom.replaceChildren();
    el.measureHost.replaceChildren();
    el.thumbs.replaceChildren();
    el.outline.replaceChildren();
    el.continuousStack.replaceChildren();
    el.continuousStack.hidden = true;
    el.pageFrame.hidden = false;
    clearPrint();
    document.body.classList.remove('layout-continuous');
    updateSidebarCount();
    el.searchInput.value = '';
    el.searchCount.textContent = '';
    el.searchCount.hidden = true;
    el.searchClear.hidden = true;
    el.searchPrev.disabled = true;
    el.searchNext.disabled = true;
    clearHighlights();
  }

  /* ------------------------------------------------------------------------
     阅读界面
     ------------------------------------------------------------------------ */

  function showReadingUI() {
    document.body.classList.remove('is-empty');
    document.body.classList.remove('dragging');
    document.body.classList.toggle('sidebar-collapsed', state.collapsed);
    el.sidebar.hidden = state.collapsed;
    el.expandSidebar.hidden = !state.collapsed;
    el.emptyState.hidden = true;
    el.stageScroll.hidden = false;
    el.topbarControls.hidden = false;
    updateCollapseLabels();
  }

  function showEmptyUI() {
    state.pages = [];
    state.current = 0;
    state.hits = [];
    state.hitIndex = -1;
    state.query = '';
    state.charCount = 0;
    state.collapsed = false;
    state.layout = 'single';
    state.sidebarMode = 'pages';
    state.outline = [];
    state.outlineActive = -1;
    document.body.classList.add('is-empty');
    document.body.classList.remove('dragging');
    document.body.classList.remove('sidebar-collapsed');
    document.body.classList.remove('layout-continuous');
    el.sidebar.hidden = true;
    el.expandSidebar.hidden = true;
    el.emptyState.hidden = false;
    el.stageScroll.hidden = true;
    el.topbarControls.hidden = true;
    el.pageZoom.replaceChildren();
    el.measureHost.replaceChildren();
    el.thumbs.replaceChildren();
    el.outline.replaceChildren();
    el.continuousStack.replaceChildren();
    el.pageFrame.hidden = false;
    applySidebarMode();
    el.docTitle.textContent = '未打开文档';
    el.docTitle.removeAttribute('title');
    el.docBadge.textContent = 'Markdown';
    el.statusStats.textContent = '未打开文档';
    el.statusStats.removeAttribute('title');
    setStatusHint('Ctrl+O 打开文件 · 拖拽文件到窗口');
    document.title = APP_TITLE;
  }

  function setSidebarCollapsed(collapsed) {
    const next = !!collapsed;
    if (!next && state.layout === 'continuous') syncContinuousCurrent();
    state.collapsed = next;
    prefs.collapsed = next;
    savePrefs();
    document.body.classList.toggle('sidebar-collapsed', next);
    document.body.classList.toggle('layout-continuous', next && state.layout === 'continuous');
    el.sidebar.hidden = next;
    el.expandSidebar.hidden = !next;
    updateCollapseLabels();

    if (!state.pages.length) return;
    applyLayoutMode();
    applyZoom();
    updateReadingHint();
    if (state.layout === 'continuous') {
      window.requestAnimationFrame(() => scrollContinuousToPage(state.current, false));
    }
  }

  function setSidebarMode(mode) {
    state.sidebarMode = mode === 'outline' ? 'outline' : 'pages';
    prefs.sidebarMode = state.sidebarMode;
    savePrefs();
    applySidebarMode();
    if (state.sidebarMode === 'outline') updateOutlineActive(true);
  }

  function applySidebarMode() {
    const pagesMode = state.sidebarMode !== 'outline';
    el.tabPages.classList.toggle('active', pagesMode);
    el.tabOutline.classList.toggle('active', !pagesMode);
    el.tabPages.setAttribute('aria-selected', String(pagesMode));
    el.tabOutline.setAttribute('aria-selected', String(!pagesMode));
    el.thumbs.hidden = !pagesMode;
    el.outline.hidden = pagesMode;
    updateSidebarCount();
    updateCollapseLabels();
  }

  function updateSidebarCount() {
    const count = state.sidebarMode === 'outline' ? state.outline.length : state.pages.length;
    el.sidebarCount.textContent = String(count);
    el.sidebarCount.title = state.sidebarMode === 'outline'
      ? count + ' 个标题'
      : count + ' 页';
  }

  function updateCollapseLabels() {
    const name = state.sidebarMode === 'outline' ? '文档大纲' : '页面预览';
    const collapseText = '收起' + name;
    const expandText = '展开' + name;
    el.collapseSidebar.title = collapseText;
    el.collapseSidebar.setAttribute('aria-label', collapseText);
    el.expandSidebar.title = expandText;
    el.expandSidebar.setAttribute('aria-label', expandText);
  }

  function applyLayoutMode() {
    if (!state.pages.length) return;
    if (state.collapsed) enterContinuous();
    else enterSingle();
  }

  function enterSingle() {
    state.layout = 'single';
    state.ignoreContinuousScroll = false;
    if (continuousSyncFrame) {
      window.cancelAnimationFrame(continuousSyncFrame);
      continuousSyncFrame = 0;
    }
    document.body.classList.remove('layout-continuous');
    el.continuousStack.hidden = true;
    el.pageFrame.hidden = false;

    for (const page of state.pages) el.measureHost.appendChild(page.el);
    el.continuousStack.replaceChildren();

    const page = state.pages[state.current];
    el.pageZoom.replaceChildren(page.el);
    page.body.scrollTop = page.scrollTop || 0;
    el.stageScroll.scrollTop = 0;
    el.stageScroll.scrollLeft = 0;

    updatePager();
    updateActiveThumb(true);
    updateOutlineActive(true);
    renderHighlights();
  }

  function enterContinuous() {
    const currentPage = state.pages[state.current];
    if (currentPage && currentPage.el.parentNode === el.pageZoom) {
      currentPage.scrollTop = currentPage.body.scrollTop;
    }

    state.layout = 'continuous';
    state.ignoreContinuousScroll = true;
    document.body.classList.add('layout-continuous');
    el.pageFrame.hidden = true;
    el.continuousStack.hidden = false;

    const fragment = document.createDocumentFragment();
    state.pages.forEach((page, index) => {
      const wrap = document.createElement('div');
      wrap.className = 'continuous-page';
      wrap.dataset.page = String(index);

      const zoom = document.createElement('div');
      zoom.className = 'continuous-zoom';
      zoom.appendChild(page.el);
      wrap.appendChild(zoom);
      fragment.appendChild(wrap);
    });

    el.continuousStack.replaceChildren(fragment);
    el.pageZoom.replaceChildren();

    updatePager();
    updateActiveThumb(false);
    updateOutlineActive(false);
    renderHighlights();
  }

  function onStageScroll() {
    if (state.layout !== 'continuous' || state.ignoreContinuousScroll) return;
    if (continuousSyncFrame) return;
    continuousSyncFrame = window.requestAnimationFrame(() => {
      continuousSyncFrame = 0;
      syncContinuousCurrent();
    });
  }

  function syncContinuousCurrent() {
    if (state.layout !== 'continuous') return;
    const wraps = el.continuousStack.children;
    if (!wraps.length) return;

    const viewport = el.stageScroll.getBoundingClientRect();
    const center = viewport.top + el.stageScroll.clientHeight / 2;
    let best = 0;
    let bestDistance = Infinity;

    for (let i = 0; i < wraps.length; i += 1) {
      const rect = wraps[i].getBoundingClientRect();
      const pageCenter = (rect.top + rect.bottom) / 2;
      const distance = Math.abs(pageCenter - center);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }

    if (best !== state.current) {
      state.current = best;
      updatePager();
      updateActiveThumb(false);
      updateOutlineActive(false);
    }
  }

  function scrollContinuousToPage(index, smooth) {
    if (state.layout !== 'continuous') return;
    const wrap = el.continuousStack.children[index];
    if (!wrap) return;

    state.ignoreContinuousScroll = true;
    const stageRect = el.stageScroll.getBoundingClientRect();
    const rect = wrap.getBoundingClientRect();
    const max = Math.max(0, el.stageScroll.scrollHeight - el.stageScroll.clientHeight);
    const target = clamp(
      el.stageScroll.scrollTop + rect.top - stageRect.top - 26,
      0,
      max
    );

    if (smooth) el.stageScroll.scrollTo({ top: target, behavior: 'smooth' });
    else el.stageScroll.scrollTop = target;

    window.requestAnimationFrame(() => {
      state.ignoreContinuousScroll = false;
    });
  }

  function updateReadingHint() {
    if (!state.pages.length) return;
    if (state.layout === 'continuous') {
      setStatusHint('连续滚动 · Ctrl+F 搜索 · 选中文本后 Ctrl+C 复制');
    } else {
      setStatusHint('← → 翻页 · 滚到底继续滚动可翻页 · Ctrl+F 搜索 · 选中文本后 Ctrl+C 复制');
    }
  }

  function buildThumbs() {
    const fragment = document.createDocumentFragment();
    state.pages.forEach((page, index) => {
      const thumb = document.createElement('button');
      thumb.type = 'button';
      thumb.className = 'thumb';
      thumb.dataset.page = String(index);
      thumb.setAttribute('aria-label', '第 ' + (index + 1) + ' 页');

      const frame = document.createElement('div');
      frame.className = 'thumb-frame';

      const zoom = document.createElement('div');
      zoom.className = 'thumb-zoom';

      const clone = page.el.cloneNode(true);
      for (const node of Array.from(clone.querySelectorAll('[id]'))) {
        node.removeAttribute('id');
      }
      const cloneBody = clone.querySelector('.page-body');
      if (cloneBody) cloneBody.scrollTop = 0;

      zoom.appendChild(clone);
      frame.appendChild(zoom);

      const label = document.createElement('span');
      label.className = 'thumb-label';
      label.textContent = '第 ' + (index + 1) + ' 页';

      thumb.appendChild(frame);
      thumb.appendChild(label);
      thumb.addEventListener('click', () => goToPage(index));
      fragment.appendChild(thumb);
    });

    el.thumbs.replaceChildren(fragment);
    updateSidebarCount();
    rescaleThumbs();
    updateActiveThumb(false);
  }

  function rescaleThumbs() {
    const frames = el.thumbs.querySelectorAll('.thumb-frame');
    for (const frame of frames) {
      const zoom = frame.firstElementChild;
      if (zoom && PAGE.w) {
        zoom.style.transform = 'scale(' + (frame.clientWidth / PAGE.w) + ')';
      }
    }
  }

  function updateActiveThumb(scrollIntoView) {
    const items = el.thumbs.children;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const active = i === state.current;
      item.classList.toggle('active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
      if (active && scrollIntoView) {
        item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  /* ------------------------------------------------------------------------
     文档大纲
     ------------------------------------------------------------------------ */

  function buildOutline() {
    state.outline = [];
    state.outlineActive = -1;

    state.pages.forEach((page, pageIndex) => {
      const headings = page.body.querySelectorAll('h1, h2, h3, h4, h5, h6');
      for (const heading of headings) {
        const text = heading.textContent.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        state.outline.push({
          level: Number(heading.tagName.charAt(1)),
          text,
          page: pageIndex,
          el: heading
        });
      }
    });

    renderOutline();
  }

  function renderOutline() {
    const fragment = document.createDocumentFragment();

    if (!state.outline.length) {
      const empty = document.createElement('div');
      empty.className = 'outline-empty';
      empty.textContent = '本文档没有标题';
      fragment.appendChild(empty);
    } else {
      state.outline.forEach((item, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'outline-item level-' + Math.min(6, Math.max(1, item.level));
        button.dataset.index = String(index);
        button.dataset.page = String(item.page);
        button.title = item.text;

        const text = document.createElement('span');
        text.className = 'outline-text';
        text.textContent = item.text;

        const page = document.createElement('span');
        page.className = 'outline-page';
        page.textContent = 'P' + (item.page + 1);

        button.appendChild(text);
        button.appendChild(page);
        button.addEventListener('click', () => jumpToOutline(index));
        fragment.appendChild(button);
      });
    }

    el.outline.replaceChildren(fragment);
    updateSidebarCount();
    updateOutlineActive(false);
  }

  function jumpToOutline(index) {
    const item = state.outline[index];
    if (!item) return;
    state.outlineActive = index;
    goToPage(item.page);
    window.requestAnimationFrame(() => {
      if (state.layout === 'continuous') {
        revealElementInContinuous(item.page, item.el);
      } else {
        scrollBodyToElement(state.pages[item.page], item.el);
      }
    });
  }

  function updateOutlineActive(scrollIntoView) {
    if (!state.outline.length) {
      state.outlineActive = -1;
      return;
    }

    let active = -1;
    const override = state.outline[state.outlineActive];
    if (override && override.page === state.current) {
      active = state.outlineActive;
    } else {
      active = state.outline.findIndex((item) => item.page === state.current);
      if (active < 0) {
        for (let i = state.outline.length - 1; i >= 0; i -= 1) {
          if (state.outline[i].page < state.current) {
            active = i;
            break;
          }
        }
      }
    }

    state.outlineActive = active;
    const items = el.outline.querySelectorAll('.outline-item');
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const isActive = i === active;
      item.classList.toggle('active', isActive);
      if (isActive) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
      if (isActive && scrollIntoView && state.sidebarMode === 'outline' && !state.collapsed) {
        item.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function scrollBodyToElement(page, element) {
    if (!page || !element || !page.body.classList.contains('has-overflow')) return;
    const rect = element.getBoundingClientRect();
    const bodyRect = page.body.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const scale = state.scale || 1;
    const top = (rect.top - bodyRect.top) / scale;
    if (top < 0 || top > page.body.clientHeight - 40) {
      page.body.scrollTop += top - 12;
    }
  }

  function revealElementInContinuous(pageIndex, element) {
    const page = state.pages[pageIndex];
    if (!page || !element || state.layout !== 'continuous') return;
    scrollBodyToElement(page, element);
    const rect = element.getBoundingClientRect();
    const stageRect = el.stageScroll.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    el.stageScroll.scrollTop += rect.top - stageRect.top - 80;
  }

  function goToPage(index, options = {}) {
    if (!state.pages.length) return;
    const target = clamp(Math.round(index), 0, state.pages.length - 1);

    if (state.layout === 'continuous') {
      if (Number.isInteger(options.outlineIndex)) state.outlineActive = options.outlineIndex;
      state.current = target;
      updatePager();
      updateActiveThumb(false);
      updateOutlineActive(false);
      renderHighlights();
      scrollContinuousToPage(target, !!options.smooth);
      return;
    }

    const page = state.pages[target];

    if (el.pageZoom.firstElementChild === page.el) {
      updatePager();
      updateActiveThumb(true);
      updateOutlineActive(true);
      renderHighlights();
      return;
    }

    const previous = state.pages[state.current];
    if (previous && previous.el.parentNode === el.pageZoom) {
      previous.scrollTop = previous.body.scrollTop;
      el.measureHost.appendChild(previous.el);
    }

    state.current = target;
    el.pageZoom.replaceChildren(page.el);
    page.body.scrollTop = page.scrollTop || 0;
    el.stageScroll.scrollTop = 0;
    el.stageScroll.scrollLeft = 0;

    updatePager();
    updateActiveThumb(true);
    updateOutlineActive(true);
    renderHighlights();
  }

  function updatePager() {
    el.pageInput.value = String(state.current + 1);
    el.pageInput.max = String(state.pages.length);
    el.pageTotal.textContent = String(state.pages.length);
    el.prevPage.disabled = state.current <= 0;
    el.nextPage.disabled = state.current >= state.pages.length - 1;
    recordHistory();
  }

  function commitPageInput() {
    if (!state.pages.length) return;
    const value = parseInt(el.pageInput.value, 10);
    if (Number.isFinite(value)) goToPage(value - 1);
    else updatePager();
  }

  function updateStats() {
    const total = state.pages.length;
    const overflowPages = state.pages.filter((page) => page.overflow).length;
    let text = total + ' 页 · ' + state.charCount.toLocaleString('zh-CN') + ' 字';
    if (overflowPages) text += ' · ' + overflowPages + ' 页含长内容';
    el.statusStats.textContent = text;
    el.statusStats.title = overflowPages
      ? '标记「含长内容」的页面高于一页，可在页内滚动查看'
      : '';
    updateSidebarCount();
  }

  function setStatusHint(text) {
    el.statusHint.textContent = text;
  }

  /* ------------------------------------------------------------------------
     显示模式与缩放
     ------------------------------------------------------------------------ */

  function normalizePrefs(raw) {
    const result = {
      zoomMode: 'fit',
      viewMode: 'fit',
      collapsed: false,
      sidebarMode: 'pages'
    };
    if (!raw || typeof raw !== 'object') return result;

    const zoom = raw.zoomMode;
    if (typeof zoom === 'number' && Number.isFinite(zoom)) {
      result.zoomMode = clamp(Math.round(zoom * 100) / 100, MIN_ZOOM, MAX_ZOOM);
    } else if (VIEW_MODES.includes(zoom)) {
      result.zoomMode = zoom;
    }

    if (VIEW_MODES.includes(raw.viewMode)) result.viewMode = raw.viewMode;
    else if (typeof result.zoomMode === 'string') result.viewMode = result.zoomMode;

    result.collapsed = !!raw.collapsed;
    result.sidebarMode = raw.sidebarMode === 'outline' ? 'outline' : 'pages';
    return result;
  }

  function loadPrefs() {
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      if (raw) return normalizePrefs(JSON.parse(raw));

      // 兼容 v1：只保存了三档显示模式，没有手动缩放与侧栏偏好。
      const legacy = window.localStorage.getItem(LEGACY_VIEW_KEY);
      if (VIEW_MODES.includes(legacy)) {
        return normalizePrefs({ zoomMode: legacy, viewMode: legacy });
      }
    } catch (error) {
      /* 隐私模式 / 禁用 localStorage 时使用默认偏好 */
    }
    return normalizePrefs(null);
  }

  function savePrefs() {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (error) {
      /* 隐私模式 / 禁用 localStorage 时忽略 */
    }
  }

  function applyPrefs() {
    state.zoomMode = prefs.zoomMode;
    state.viewMode = prefs.viewMode;
    state.collapsed = prefs.collapsed;
    state.sidebarMode = prefs.sidebarMode;
  }

  function setViewMode(mode) {
    if (!VIEW_MODES.includes(mode)) return;
    state.viewMode = mode;
    state.zoomMode = mode;
    prefs.viewMode = mode;
    prefs.zoomMode = mode;
    savePrefs();
    updateViewModeButtons();
    applyZoom();
  }

  function updateViewModeButtons() {
    const activeMode = VIEW_MODES.includes(state.zoomMode) ? state.zoomMode : null;
    const mapping = [
      [el.modeWidth, 'width'],
      [el.modeActual, 'actual'],
      [el.modePage, 'fit']
    ];
    for (const [button, mode] of mapping) {
      const active = activeMode === mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  function fitScale() {
    const rect = el.stageScroll.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return 1;
    const availableWidth = Math.max(200, rect.width - 80);
    const availableHeight = Math.max(200, rect.height - 58);
    const fit = Math.min(availableWidth / PAGE.w, availableHeight / PAGE.h, FIT_MAX);
    return clamp(fit, MIN_ZOOM, MAX_ZOOM);
  }

  function fitWidthScale() {
    const rect = el.stageScroll.getBoundingClientRect();
    if (rect.width < 40) return 1;
    const availableWidth = Math.max(200, rect.width - 80);
    return clamp(availableWidth / PAGE.w, MIN_ZOOM, MAX_ZOOM);
  }

  function applyZoom() {
    if (!state.pages.length) return;

    let scale;
    if (state.zoomMode === 'fit') scale = fitScale();
    else if (state.zoomMode === 'width') scale = fitWidthScale();
    else if (state.zoomMode === 'actual') scale = 1;
    else scale = clamp(Number(state.zoomMode) || 1, MIN_ZOOM, MAX_ZOOM);

    state.scale = scale;
    const width = PAGE.w * scale;
    const height = PAGE.h * scale;

    el.pageFrame.style.width = width + 'px';
    el.pageFrame.style.height = height + 'px';
    el.pageZoom.style.transform = 'scale(' + scale + ')';

    if (state.layout === 'continuous') {
      el.continuousStack.style.width = width + 'px';
      const wraps = el.continuousStack.children;
      for (const wrap of wraps) {
        wrap.style.width = width + 'px';
        wrap.style.height = height + 'px';
        const zoom = wrap.firstElementChild;
        if (zoom) zoom.style.transform = 'scale(' + scale + ')';
      }
      const pageIndex = state.current;
      window.requestAnimationFrame(() => {
        if (state.layout === 'continuous' && state.pages.length) {
          scrollContinuousToPage(pageIndex, false);
        }
      });
    }

    updateViewModeButtons();
    const percent = Math.round(scale * 100);
    el.zoomLabel.textContent = percent + '%';
    if (state.zoomMode === 'fit') {
      el.zoomLabel.title = '整页显示（' + percent + '%）';
    } else if (state.zoomMode === 'width') {
      el.zoomLabel.title = '满宽显示（' + percent + '%）';
    } else if (state.zoomMode === 'actual') {
      el.zoomLabel.title = '1:1 显示（100%）';
    } else {
      el.zoomLabel.title = '手动缩放（' + percent + '%），点击恢复' + viewModeName(state.viewMode);
    }
  }

  function stepZoom(delta) {
    if (!state.pages.length) return;
    const base = typeof state.zoomMode === 'number' ? state.zoomMode : state.scale;
    state.zoomMode = clamp(Math.round((base + delta) * 10) / 10, MIN_ZOOM, MAX_ZOOM);
    prefs.zoomMode = state.zoomMode;
    savePrefs();
    updateViewModeButtons();
    applyZoom();
  }

  function viewModeName(mode) {
    if (mode === 'width') return '满宽显示';
    if (mode === 'actual') return '1:1 显示';
    return '整页显示';
  }

  /* ------------------------------------------------------------------------
     搜索
     ------------------------------------------------------------------------ */

  function runSearch(query) {
    state.query = String(query == null ? '' : query);
    state.hits = state.query.trim() ? findHits(state.query) : [];
    state.hitIndex = -1;
    updateSearchUI();
    renderHighlights();

    if (!state.hits.length) return;

    let preferred = state.hits.findIndex((hit) => hit.page === state.current);
    if (preferred < 0) preferred = 0;
    activateHit(preferred, true);
  }

  function findHits(query) {
    const needle = query.toLowerCase();
    const hits = [];

    for (let pageIndex = 0; pageIndex < state.pages.length; pageIndex += 1) {
      const body = state.pages[pageIndex].body;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      let node = walker.nextNode();
      while (node) {
        const text = node.nodeValue.toLowerCase();
        let offset = 0;
        while (offset <= text.length) {
          const found = text.indexOf(needle, offset);
          if (found < 0) break;
          hits.push({ page: pageIndex, node, offset: found, length: query.length });
          if (hits.length >= MAX_HITS) return hits;
          offset = found + Math.max(1, query.length);
        }
        node = walker.nextNode();
      }
    }

    return hits;
  }

  function activateHit(index, jump) {
    const total = state.hits.length;
    if (!total) return;
    state.hitIndex = ((index % total) + total) % total;
    const hit = state.hits[state.hitIndex];

    if (state.layout === 'continuous') {
      if (jump) {
        state.current = hit.page;
        updatePager();
        updateActiveThumb(false);
        updateOutlineActive(false);
      }
      renderHighlights();
    } else if (jump && hit.page !== state.current) {
      goToPage(hit.page);
    } else {
      renderHighlights();
    }

    updateSearchUI();

    if (hit.page === state.current) {
      const range = makeRange(hit);
      if (range) {
        const hitIndex = state.hitIndex;
        window.requestAnimationFrame(() => {
          // 搜索后用户可能立刻翻页或清除搜索，过期的滚动请求不应把页面拉回去。
          if (state.hitIndex !== hitIndex) return;
          if (state.hits[hitIndex] !== hit) return;
          if (hit.page !== state.current) return;
          if (state.layout === 'continuous') revealRangeInContinuous(hit.page, range);
          else revealRange(range);
        });
      }
    }
  }

  function updateSearchUI() {
    const hasQuery = state.query.trim().length > 0;
    el.searchCount.hidden = !hasQuery;
    el.searchClear.hidden = !hasQuery;

    if (hasQuery) {
      const total = state.hits.length;
      const position = state.hitIndex >= 0 ? state.hitIndex + 1 : 0;
      el.searchCount.textContent = position + ' / ' + total;
      el.searchCount.classList.toggle('no-hit', total === 0);
      el.searchCount.title = total === 0 ? '没有找到匹配内容' : '当前命中 / 总命中';
    } else {
      el.searchCount.classList.remove('no-hit');
      el.searchCount.removeAttribute('title');
    }

    el.searchPrev.disabled = !state.hits.length;
    el.searchNext.disabled = !state.hits.length;
  }

  function clearSearch(focus) {
    state.query = '';
    state.hits = [];
    state.hitIndex = -1;
    el.searchInput.value = '';
    clearHighlights();
    updateSearchUI();
    if (focus) el.searchInput.focus();
  }

  function makeRange(hit) {
    if (!hit.node || typeof hit.node.nodeValue !== 'string') return null;
    if (hit.node.nodeValue.length < hit.offset + hit.length) return null;
    const range = document.createRange();
    range.setStart(hit.node, hit.offset);
    range.setEnd(hit.node, hit.offset + hit.length);
    return range;
  }

  function supportsHighlights() {
    return typeof Highlight === 'function' && !!window.CSS && !!window.CSS.highlights;
  }

  function clearHighlights() {
    if (!supportsHighlights()) return;
    window.CSS.highlights.delete(HIGHLIGHT_ALL);
    window.CSS.highlights.delete(HIGHLIGHT_ACTIVE);
  }

  function renderHighlights() {
    if (!supportsHighlights()) return;
    clearHighlights();
    if (!state.query.trim() || !state.hits.length) return;

    const continuous = state.layout === 'continuous';
    const pageIndex = state.current;
    const active = state.hitIndex >= 0 ? state.hits[state.hitIndex] : null;
    const ranges = [];

    for (const hit of state.hits) {
      if (!continuous && hit.page !== pageIndex) continue;
      if (active && hit === active) continue;
      const range = makeRange(hit);
      if (range) ranges.push(range);
    }

    if (ranges.length) {
      window.CSS.highlights.set(HIGHLIGHT_ALL, new Highlight(...ranges));
    }

    if (active && (continuous || active.page === pageIndex)) {
      const activeRange = makeRange(active);
      if (activeRange) {
        window.CSS.highlights.set(HIGHLIGHT_ACTIVE, new Highlight(activeRange));
      }
    }
  }

  function scrollBodyToRange(page, range) {
    if (!page || !page.body.classList.contains('has-overflow')) return;
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const bodyRect = page.body.getBoundingClientRect();
    const scale = state.scale || 1;
    const top = (rect.top - bodyRect.top) / scale;
    const bottom = (rect.bottom - bodyRect.top) / scale;
    const visibleHeight = page.body.clientHeight;

    if (top < 0) {
      page.body.scrollTop += top - 12;
    } else if (bottom > visibleHeight) {
      page.body.scrollTop += bottom - visibleHeight + 12;
    }
  }

  function revealRange(range) {
    const page = state.pages[state.current];
    if (!page || page.el.parentNode !== el.pageZoom) return;
    scrollBodyToRange(page, range);
  }

  function revealRangeInContinuous(pageIndex, range) {
    const page = state.pages[pageIndex];
    if (!page || state.layout !== 'continuous') return;
    scrollBodyToRange(page, range);
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const stageRect = el.stageScroll.getBoundingClientRect();
    el.stageScroll.scrollTop += rect.top - stageRect.top - 80;
  }

  /* ------------------------------------------------------------------------
     滚轮翻页（单页模式）
     ------------------------------------------------------------------------ */

  function onStageWheel(event) {
    if (!state.pages.length || state.layout === 'continuous' || event.ctrlKey) return;
    if (!event.deltaY) return;

    const direction = event.deltaY > 0 ? 1 : -1;
    const page = state.pages[state.current];
    const body = page.body;
    const delta = normalizeWheelDelta(event);

    if (body.classList.contains('has-overflow') && canScrollElement(body, direction)) {
      event.preventDefault();
      body.scrollTop += delta;
      return;
    }

    if (canScrollElement(el.stageScroll, direction)) return;

    event.preventDefault();
    const now = window.performance.now();
    if (now - lastWheelTurn < 800) return;

    if (direction !== wheelDirection) {
      wheelDirection = direction;
      wheelAccum = 0;
    }
    wheelAccum += delta;

    window.clearTimeout(wheelResetTimer);
    wheelResetTimer = window.setTimeout(() => {
      wheelAccum = 0;
      wheelDirection = 0;
    }, 350);

    if (Math.abs(wheelAccum) < 40) return;

    wheelAccum = 0;
    wheelDirection = 0;
    lastWheelTurn = now;
    goToPage(state.current + direction);
  }

  function normalizeWheelDelta(event) {
    let delta = event.deltaY;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= Math.max(1, el.stageScroll.clientHeight);
    return delta;
  }

  function canScrollElement(element, direction) {
    const max = element.scrollHeight - element.clientHeight;
    if (max <= 1) return false;
    return direction > 0 ? element.scrollTop < max - 1 : element.scrollTop > 1;
  }

  /* ------------------------------------------------------------------------
     键盘与拖拽
     ------------------------------------------------------------------------ */

  function onKeyDown(event) {
    const key = event.key;
    const target = event.target;
    const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' ||
      (target && target.isContentEditable);

    if ((event.ctrlKey || event.metaKey) && !event.altKey && key.toLowerCase() === 'f') {
      if (!state.pages.length) return;
      event.preventDefault();
      el.searchInput.focus();
      el.searchInput.select();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && key.toLowerCase() === 'o') {
      event.preventDefault();
      el.fileInput.click();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && key.toLowerCase() === 'p') {
      if (!state.pages.length) return;
      event.preventDefault();
      printDocument();
      return;
    }

    if (typing) return;
    if (!state.pages.length) return;

    if ((key === 'ArrowLeft' || key === 'ArrowRight' || key === 'PageUp' || key === 'PageDown') && hasTextSelection()) {
      return;
    }

    switch (key) {
      case 'ArrowRight':
      case 'PageDown':
        event.preventDefault();
        goToPage(state.current + 1);
        break;
      case 'ArrowLeft':
      case 'PageUp':
        event.preventDefault();
        goToPage(state.current - 1);
        break;
      case 'Home':
        event.preventDefault();
        goToPage(0);
        break;
      case 'End':
        event.preventDefault();
        goToPage(state.pages.length - 1);
        break;
      case 'Escape':
        if (state.drawerOpen) closeFileDrawer();
        else if (state.query) clearSearch(false);
        break;
      default:
        break;
    }
  }

  function hasTextSelection() {
    const selection = window.getSelection();
    return !!selection && !selection.isCollapsed && selection.toString().trim().length > 0;
  }

  function hasFiles(event) {
    const transfer = event.dataTransfer;
    if (!transfer) return false;
    const types = transfer.types || [];
    for (const type of types) {
      if (type === 'Files') return true;
    }
    return false;
  }

  function onDragEnter(event) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    document.body.classList.add('dragging');
  }

  function onDragOver(event) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  function onDragLeave(event) {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dragging');
  }

  function onDrop(event) {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    resetDragState();
    if (file) openFile(file);
  }

  function resetDragState() {
    dragDepth = 0;
    document.body.classList.remove('dragging');
  }

  /* ------------------------------------------------------------------------
     打印
     ------------------------------------------------------------------------ */

  function preparePrint() {
    if (!state.pages.length) return false;
    if (el.printRoot.childElementCount) return true;

    const fragment = document.createDocumentFragment();
    state.pages.forEach((page) => {
      const sheet = document.createElement('div');
      sheet.className = 'print-sheet' + (page.overflow ? ' is-overflow' : '');

      const clone = page.el.cloneNode(true);
      for (const node of Array.from(clone.querySelectorAll('[id]'))) {
        node.removeAttribute('id');
      }
      const body = clone.querySelector('.page-body');
      if (body) {
        body.scrollTop = 0;
        body.scrollLeft = 0;
      }

      sheet.appendChild(clone);
      fragment.appendChild(sheet);
    });

    el.printRoot.replaceChildren(fragment);
    return true;
  }

  function clearPrint() {
    el.printRoot.replaceChildren();
  }

  function printDocument() {
    if (!state.pages.length) return;
    preparePrint();

    const tauri = window.__TAURI_INTERNALS__;
    const isMac = /Mac/i.test(navigator.platform || navigator.userAgent || '');
    if (isMac && tauri && typeof tauri.invoke === 'function') {
      tauri.invoke('print_document').catch((error) => {
        try {
          window.print();
        } catch (fallbackError) {
          clearPrint();
          toast('打印失败：' + errorMessage(fallbackError || error));
        }
      });
      return;
    }

    if (window.moyueDesktop && typeof window.moyueDesktop.print === 'function') {
      window.moyueDesktop.print()
        .then(() => clearPrint())
        .catch((error) => {
          clearPrint();
          toast('打印失败：' + errorMessage(error));
        });
      return;
    }

    try {
      window.print();
    } catch (error) {
      clearPrint();
      toast('打印失败：' + errorMessage(error));
    }
  }

  /* ------------------------------------------------------------------------
     工具
     ------------------------------------------------------------------------ */

  /* ------------------------------------------------------------------------
     本目录文件、历史记录与右侧文件抽屉
     ------------------------------------------------------------------------ */

  function isMarkdownFile(name) {
    return /\.(md|markdown)$/i.test(String(name || ''));
  }

  function loadHistory() {
    try {
      const raw = JSON.parse(window.localStorage.getItem(HISTORY_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      const normalized = raw
        .filter((item) => item && typeof item.name === 'string' && Number.isFinite(Number(item.page)))
        .map((item) => ({
          name: item.name,
          page: Math.max(0, Math.round(Number(item.page) || 0)),
          total: Math.max(0, Math.round(Number(item.total) || 0)),
          lastRead: Number(item.lastRead) || 0,
          dirPath: typeof item.dirPath === 'string' ? item.dirPath : '',
          fullPath: typeof item.fullPath === 'string' ? item.fullPath : ''
        }))
        .map((item) => ({
          ...item,
          fullPath: decodePath(item.fullPath || (item.dirPath ? joinPath(item.dirPath, item.name) : ''))
        }))
        .sort((a, b) => b.lastRead - a.lastRead);
      const seen = new Set();
      return normalized.filter((item) => {
        const key = historyKey(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, 80);
    } catch (error) {
      return [];
    }
  }

  function saveHistory() {
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, 80)));
    } catch (error) {
      /* 隐私模式 / 禁用 localStorage 时忽略 */
    }
  }

  function recordHistory() {
    if (!state.name || !state.pages.length) return;
    if (state.name === '示例文档.md') return;
    const entry = {
      name: state.name,
      page: clamp(state.current, 0, state.pages.length - 1),
      total: state.pages.length,
      lastRead: Date.now(),
      dirPath: state.sourceDir || currentDirectoryPath(),
      fullPath: decodePath(state.sourceFullPath || joinPath(state.sourceDir || currentDirectoryPath(), state.name))
    };
    state.history = [entry, ...state.history.filter((item) =>
      historyKey(item) !== historyKey(entry)
    )].slice(0, 80);
    saveHistory();
    if (state.drawerOpen) renderFileDrawer();
  }

  function baseDirectoryName() {
    const path = location.pathname.replace(/\/+$/, '');
    const segments = path.split('/');
    if (segments.length && /\.[a-z0-9]+$/i.test(segments[segments.length - 1])) segments.pop();
    const raw = decodeURIComponent(segments.pop() || '');
    return raw || '本目录';
  }

  function currentDirectoryPath() {
    // 使用 HTML 所在目录的完整路径做 key；等价于按 pathname 的 MD5 隔离目录缓存。
    return location.pathname.replace(/[^/]*$/, '');
  }

  function directoryCacheKey(path = currentDirectoryPath()) {
    return 'dir:' + path;
  }

  function decodePath(value) {
    try {
      return decodeURIComponent(value);
    } catch (error) {
      return value;
    }
  }

  function joinPath(dir, name) {
    // location.pathname 是百分号编码；名称已经由目录列表解码，避免二次解码 %。
    return decodePath(String(dir || '')) + String(name || '');
  }

  function shortHash(text) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    const value = String(text || '');
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 16777619);
      h2 = Math.imul(h2 ^ code, 2246822519);
    }
    return ((h1 >>> 0).toString(36) + (h2 >>> 0).toString(36)).slice(0, 8);
  }

  function historyKey(entry) {
    if (entry.fullPath) return entry.fullPath;
    return (entry.dirPath || '') + '::' + entry.name;
  }

  function closeFileDrawer() {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    el.fileDrawer.classList.remove('open');
    el.fileDrawerMask.classList.remove('open');
    el.openMenuBtn.classList.remove('active');
    window.setTimeout(() => {
      if (!state.drawerOpen) {
        el.fileDrawer.hidden = true;
        el.fileDrawerMask.hidden = true;
      }
    }, 240);
  }

  function openFileDrawer() {
    if (!state.directoryFiles.length && !state.history.length) {
      toast('当前目录没有 Markdown 文件，也没有历史记录');
      return;
    }
    if (!state.directoryFiles.length) state.drawerTab = 'history';
    else if (!state.history.length) state.drawerTab = 'files';
    state.drawerOpen = true;
    el.fileDrawer.hidden = false;
    el.fileDrawerMask.hidden = false;
    renderFileDrawer();
    window.requestAnimationFrame(() => {
      if (!state.drawerOpen) return;
      el.fileDrawer.classList.add('open');
      el.fileDrawerMask.classList.add('open');
    });
    el.openMenuBtn.classList.add('active');
  }

  function handleOpenButton() {
    if (state.drawerOpen) closeFileDrawer();
    el.fileInput.click();
  }

  function handleOpenMenuButton() {
    if (state.drawerOpen) {
      closeFileDrawer();
      return;
    }
    // 新目录且没有历史时，箭头按钮执行主按钮的打开文件功能。
    if (!state.directoryFiles.length && !state.history.length) {
      el.fileInput.click();
      return;
    }
    openFileDrawer();
  }

  function setDrawerTab(tab) {
    state.drawerTab = tab === 'history' ? 'history' : 'files';
    if (state.drawerTab === 'files' && !state.directoryFiles.length && state.history.length) {
      state.drawerTab = 'history';
    }
    if (state.drawerTab === 'history' && !state.history.length && state.directoryFiles.length) {
      state.drawerTab = 'files';
    }
    renderFileDrawer();
  }

  function createFileCard(entry, options = {}) {
    const card = document.createElement('div');
    card.className = 'file-card';
    card.title = entry.fullPath || entry.name;
    card.dataset.name = entry.name;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    const thumb = document.createElement('span');
    thumb.className = 'file-thumb';
    const mark = document.createElement('span');
    mark.className = 'file-thumb-mark';
    mark.textContent = 'MD';
    const lines = document.createElement('span');
    lines.className = 'file-thumb-lines';
    const etag = document.createElement('span');
    etag.className = 'file-card-etag';
    etag.textContent = 'eTag:' + shortHash(entry.fullPath || entry.name);
    thumb.append(mark, lines, etag);

    const name = document.createElement('span');
    name.className = 'file-card-name';
    name.textContent = entry.name;

    const meta = document.createElement('span');
    meta.className = 'file-card-meta';
    if (options.history) {
      const total = entry.total ? ' / ' + entry.total : '';
      meta.textContent = '继续阅读 · 第 ' + (entry.page + 1) + total + ' 页';
    } else {
      meta.textContent = 'Markdown 文档';
    }

    card.append(thumb, name, meta);
    if (options.history) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'file-card-delete';
      remove.title = '删除这条历史记录';
      remove.setAttribute('aria-label', '删除历史记录：' + entry.name);
      remove.textContent = '×';
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        removeHistoryEntry(entry.name);
      });
      card.appendChild(remove);
    }
    card.addEventListener('click', () => {
      if (options.history) openHistoryEntry(entry);
      else openDirectoryEntry(entry);
    });
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (options.history) openHistoryEntry(entry);
      else openDirectoryEntry(entry);
    });
    return card;
  }

  function removeHistoryEntry(name) {
    state.history = state.history.filter((item) => item.name !== name);
    saveHistory();
    if (state.drawerOpen) {
      if (!state.history.length && !state.directoryFiles.length) closeFileDrawer();
      else renderFileDrawer();
    }
  }

  function confirmDialog(options) {
    return new Promise((resolve) => {
      el.confirmTitle.textContent = options.title || '请确认';
      el.confirmMessage.textContent = options.message || '';
      el.confirmOk.textContent = options.confirmText || '确定';
      el.confirmCancel.textContent = options.cancelText || '取消';
      el.confirmModal.hidden = false;
      window.requestAnimationFrame(() => el.confirmModal.classList.add('open'));

      const close = (result) => {
        el.confirmModal.classList.remove('open');
        document.removeEventListener('keydown', onKey, true);
        window.setTimeout(() => {
          if (!el.confirmModal.classList.contains('open')) el.confirmModal.hidden = true;
        }, 160);
        resolve(result);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close(false);
        }
      };
      el.confirmCancel.onclick = () => close(false);
      el.confirmOk.onclick = () => close(true);
      el.confirmModal.onclick = (event) => {
        if (event.target === el.confirmModal) close(false);
      };
      document.addEventListener('keydown', onKey, true);
      el.confirmCancel.focus();
    });
  }

  async function clearHistory() {
    if (!state.history.length) return;
    const confirmed = await confirmDialog({
      title: '清空历史记录',
      message: '确定清空全部历史浏览记录吗？此操作不可恢复。',
      confirmText: '清空'
    });
    if (!confirmed) return;
    state.history = [];
    saveHistory();
    if (state.drawerOpen) {
      if (!state.directoryFiles.length) closeFileDrawer();
      else {
        state.drawerTab = 'files';
        renderFileDrawer();
      }
    }
  }

  function renderHomeDirectory() {
    const files = state.directoryFiles;
    el.homeDirShelf.hidden = files.length === 0;
    if (!files.length) {
      el.homeFileStrip.replaceChildren();
      return;
    }
    el.homeDirMeta.textContent = (state.directoryName ? state.directoryName + ' · ' : '') +
      files.length + ' 个 Markdown 文件';
    const fragment = document.createDocumentFragment();
    for (const entry of files) fragment.appendChild(createFileCard(entry));
    el.homeFileStrip.replaceChildren(fragment);
  }

  function renderFileDrawer() {
    const hasFiles = state.directoryFiles.length > 0;
    const hasHistory = state.history.length > 0;
    el.fileDrawerTabs.hidden = !hasFiles && !hasHistory;
    el.drawerTabFiles.hidden = !hasFiles;
    el.drawerTabHistory.hidden = !hasHistory;
    el.clearHistoryBtn.hidden = !hasHistory || state.drawerTab !== 'history';
    el.drawerTabFiles.classList.toggle('active', state.drawerTab === 'files');
    el.drawerTabHistory.classList.toggle('active', state.drawerTab === 'history');
    el.drawerTabFiles.setAttribute('aria-selected', String(state.drawerTab === 'files'));
    el.drawerTabHistory.setAttribute('aria-selected', String(state.drawerTab === 'history'));
    el.fileDrawerSub.textContent = state.drawerTab === 'history'
      ? '按最近阅读排序，点击继续'
      : (state.directoryName ? state.directoryName : '当前目录');

    const body = document.createDocumentFragment();
    if (state.drawerTab === 'files' && hasFiles) {
      const grid = document.createElement('div');
      grid.className = 'drawer-file-grid';
      for (const entry of state.directoryFiles) grid.appendChild(createFileCard(entry));
      body.appendChild(grid);
    } else if (state.drawerTab === 'history' && hasHistory) {
      const grid = document.createElement('div');
      grid.className = 'drawer-file-grid';
      for (const entry of state.history) grid.appendChild(createFileCard(entry, { history: true }));
      body.appendChild(grid);
    } else {
      const empty = document.createElement('div');
      empty.className = 'drawer-empty';
      empty.textContent = '还没有可用的文档';
      body.appendChild(empty);
    }
    el.fileDrawerBody.replaceChildren(body);
  }

  function setDirectoryFiles(files, source, name) {
    const dirPath = currentDirectoryPath();
    for (const entry of files) {
      if (!entry.fullPath) {
        try {
          entry.fullPath = entry.url
            ? decodeURIComponent(new URL(entry.url, location.href).pathname)
            : joinPath(dirPath, entry.name);
        } catch (error) {
          entry.fullPath = joinPath(dirPath, entry.name);
        }
      }
    }
    state.directoryFiles = files;
    state.directorySource = source;
    state.directoryName = name || '';
    if (files.length) el.authDirBtn.hidden = true;
    renderHomeDirectory();
    if (state.drawerOpen) renderFileDrawer();
  }

  function parseDirectoryListing(text) {
    const result = [];
    const seen = new Set();
    const add = (name, url) => {
      if (!isMarkdownFile(name) || seen.has(name)) return;
      seen.add(name);
      result.push({ name, url: new URL(url, location.href).href, kind: 'fetch' });
    };

    const re = /addRow\(\s*("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")\s*,\s*(\d)/g;
    let match;
    while ((match = re.exec(text))) {
      if (match[3] !== '0') continue;
      try {
        const name = JSON.parse(match[1]);
        const url = JSON.parse(match[2]);
        add(name, url);
      } catch (error) {
        /* 目录列表行不是 JSON 字符串时跳过 */
      }
    }

    if (!result.length) {
      try {
        const doc = new DOMParser().parseFromString(text, 'text/html');
        doc.querySelectorAll('a[href]').forEach((anchor) => {
          const href = anchor.getAttribute('href') || '';
          if (!href || href.endsWith('/') || href.startsWith('?') || href.startsWith('#')) return;
          const name = decodeURIComponent(anchor.textContent.trim() || href.split('/').pop());
          add(name, href);
        });
      } catch (error) {
        /* 非 HTML 目录列表 */
      }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }

  async function scanDirectoryViaFetch() {
    try {
      const response = await fetch('./', { cache: 'no-store' });
      if (!response.ok && response.status !== 0) return null;
      const text = await response.text();
      if (!/<html|<!doctype|addRow\(/i.test(text)) return null;
      return parseDirectoryListing(text);
    } catch (error) {
      return null;
    }
  }

  async function scanDirectoryHandle(handle) {
    const files = [];
    for await (const [name, entry] of handle.entries()) {
      if (entry.kind === 'file' && isMarkdownFile(name)) {
        files.push({ name, handle: entry, kind: 'fs' });
      }
    }
    files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    directoryHandle = handle;
    setDirectoryFiles(files, 'handle', handle.name);
  }

  function openDirectoryDatabase() {
    return new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DIR_DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DIR_STORE_NAME)) {
          request.result.createObjectStore(DIR_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function loadStoredDirectoryHandle(path = currentDirectoryPath()) {
    try {
      const db = await openDirectoryDatabase();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DIR_STORE_NAME, 'readonly');
        const request = tx.objectStore(DIR_STORE_NAME).get(directoryCacheKey(path));
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
    } catch (error) {
      return null;
    }
  }

  async function storeDirectoryHandle(handle) {
    try {
      const db = await openDirectoryDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DIR_STORE_NAME, 'readwrite');
        tx.objectStore(DIR_STORE_NAME).put({
          handle,
          path: currentDirectoryPath(),
          href: location.href,
          name: handle.name
        }, directoryCacheKey());
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (error) {
      /* IndexedDB 不可用时不影响本次会话 */
    }
  }

  async function authorizeDirectory() {
    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const handle = await window.showDirectoryPicker({ mode: 'read' });
        await storeDirectoryHandle(handle);
        await scanDirectoryHandle(handle);
        return;
      } catch (error) {
        if (error && error.name === 'AbortError') return;
      }
    }
    el.dirInput.click();
  }

  async function handleDirInputChange() {
    const files = Array.from(el.dirInput.files || []).filter((file) => isMarkdownFile(file.name));
    el.dirInput.value = '';
    if (!files.length) {
      toast('所选目录没有 Markdown 文件');
      return;
    }
    setDirectoryFiles(
      files.map((file) => ({ name: file.name, file, kind: 'file' })),
      'input',
      (files[0].webkitRelativePath || '').split('/')[0] || '本目录'
    );
  }

  async function initializeDirectoryBrowser() {
    const fetched = await scanDirectoryViaFetch();
    if (fetched !== null) {
      setDirectoryFiles(fetched, 'fetch', baseDirectoryName());
      return;
    }
    const supportsPicker = typeof window.showDirectoryPicker === 'function';
    const supportsWebkit = 'webkitdirectory' in HTMLInputElement.prototype;
    if (!supportsPicker && !supportsWebkit) return;

    // 普通 file:// 页面默认禁止 fetch 目录；先显示一次授权入口，再尝试恢复上次句柄。
    el.authDirBtn.hidden = false;
    if (supportsPicker) {
      const stored = await loadStoredDirectoryHandle();
      const handle = stored && stored.handle ? stored.handle : null;
      // 只按当前目录 key 取句柄；旧版没有 path 的 raw handle 一律不恢复，避免串目录。
      if (handle && stored.path === currentDirectoryPath()) {
        try {
          const permission = await handle.queryPermission({ mode: 'read' });
          if (permission === 'granted') {
            await scanDirectoryHandle(handle);
          }
        } catch (error) {
          /* 句柄已失效，保留授权入口 */
        }
      }
    }
  }

  async function openDirectoryEntry(entry, page = 0) {
    closeFileDrawer();
    setStatusHint('正在读取文件…');
    try {
      let buffer;
      if (entry.file) {
        state.fileCache.set(entry.name, entry.file);
        buffer = await entry.file.arrayBuffer();
      } else if (entry.handle) {
        const file = await entry.handle.getFile();
        state.fileCache.set(entry.name, file);
        buffer = await file.arrayBuffer();
      } else if (entry.url) {
        const response = await fetch(entry.url, { cache: 'no-store' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        buffer = await response.arrayBuffer();
      } else {
        throw new Error('无法读取文件');
      }
      const text = decodeBuffer(buffer);
      if (text === null) {
        toast('无法读取：这似乎不是文本文件');
        setStatusHint('Ctrl+O 打开文件 · 拖拽文件到窗口');
        return;
      }
      const sourceDir = currentDirectoryPath();
      const fullPath = decodePath(entry.fullPath || (entry.url
        ? new URL(entry.url).pathname
        : joinPath(sourceDir, entry.name)));
      await openText(entry.name, text, { page, sourceDir, fullPath });
    } catch (error) {
      console.error(error);
      toast('打开失败：' + errorMessage(error));
      setStatusHint('Ctrl+O 打开文件 · 拖拽文件到窗口');
    }
  }

  async function openHistoryEntry(entry) {
    const dirPath = entry.dirPath || currentDirectoryPath();
    const fromDirectory = dirPath === currentDirectoryPath()
      ? state.directoryFiles.find((item) => item.name === entry.name)
      : null;
    if (fromDirectory) {
      await openDirectoryEntry(fromDirectory, entry.page);
      return;
    }
    const cacheKey = dirPath + '::' + entry.name;
    const fullPath = decodePath(entry.fullPath || joinPath(dirPath, entry.name));
    if (state.fileCache.has(cacheKey)) {
      closeFileDrawer();
      await openFile(state.fileCache.get(cacheKey), entry.page, { sourceDir: dirPath, fullPath });
      return;
    }
    // 历史文件来自已授权的目录时，复用保存的目录句柄；点击本身就是用户手势，可申请权限。
    const stored = await loadStoredDirectoryHandle(dirPath);
    const handle = stored && stored.handle ? stored.handle : null;
    if (handle) {
      try {
        let permission = await handle.queryPermission({ mode: 'read' });
        if (permission !== 'granted') {
          permission = await handle.requestPermission({ mode: 'read' });
        }
        if (permission === 'granted') {
          const fileHandle = await handle.getFileHandle(entry.name);
          const file = await fileHandle.getFile();
          closeFileDrawer();
          await openFile(file, entry.page, { sourceDir: dirPath, fullPath });
          return;
        }
      } catch (error) {
        /* 继续走重新选择文件 */
      }
    }
    closeFileDrawer();
    state.pendingHistory = {
      name: entry.name,
      page: entry.page,
      sourceDir: dirPath,
      fullPath
    };
    toast('请重新选择文件：' + entry.name);
    el.fileInput.click();
  }

  function getDemoSource() {
    const node = document.getElementById('demoSource');
    return node ? node.textContent.trim() : '';
  }

  function extensionOf(name) {
    const match = /\.([a-z0-9]{1,6})$/i.exec(name || '');
    return match ? match[1].toUpperCase() : '';
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      el.toast.classList.remove('show');
    }, 3200);
  }
})();
