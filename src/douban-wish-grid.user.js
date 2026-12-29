// ==UserScript==
// @name         豆瓣影视收藏 · 自适应海报网格 + 自动加载全部 + 三态与资源搜索
// @namespace    https://github.com/anaconda110/douban-wish-grid
// @homepageURL  https://github.com/anaconda110/douban-wish-grid
// @supportURL   https://github.com/anaconda110/douban-wish-grid/issues
// @downloadURL  https://github.com/anaconda110/douban-wish-grid/releases/latest/download/douban-wish-grid.user.js
// @updateURL    https://github.com/anaconda110/douban-wish-grid/releases/latest/download/douban-wish-grid.user.js
// @version      1.9.0
// @description  将豆瓣影视“想看 / 在看 / 看过”收藏列表改为自适应海报网格、自动加载全部分页，并提供三态切换及云易搜/狗盘快捷搜索；影视详情页也可直接搜索资源。
// @match        https://movie.douban.com/subject/*
// @match        https://movie.douban.com/people/*/wish*
// @match        https://movie.douban.com/people/*/do*
// @match        https://movie.douban.com/people/*/collect*
// @match        https://movie.douban.com/mine*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
// 路径说明：@match 只能按前缀匹配，精确的收藏列表/详情页路径由脚本内的 detectListStatus 与 isSubjectPage 判定。

(function () {
  'use strict';

  if (window.top !== window.self) return;

  const STATUS_LABELS = Object.freeze({
    wish: '想看',
    do: '在看',
    collect: '看过'
  });
  const STATUS_ORDER = Object.freeze(['wish', 'do', 'collect']);
  const HAN_CHARACTER = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  const KANA_HANGUL_OR_OTHER = /[\u0370-\u03ff\u0400-\u04ff\u3040-\u30ff\uac00-\ud7af]/;
  const LATIN_LETTER = /[A-Za-z\u00c0-\u024f]/;
  const TITLE_SEPARATOR = /\s+[/／]\s+|\s*／\s*/;
  const PAGE_TITLE_SUFFIX = /\s*[（(]\s*豆瓣\s*[）)]\s*$/;

  function detectListStatus() {
    const pathMatch = /^\/people\/[^/]+\/(wish|do|collect)\/?$/.exec(location.pathname);
    if (pathMatch) return pathMatch[1];

    if (/^\/mine\/?$/.test(location.pathname)) {
      const status = new URLSearchParams(location.search).get('status');
      return STATUS_ORDER.includes(status) ? status : null;
    }

    return null;
  }

  const listStatus = detectListStatus();
  const isSubjectPage = /^\/subject\/\d+\/?$/.test(location.pathname);
  if (!listStatus && !isSubjectPage) return;

  // 测试钩子：仅在页面预先设置 window.__DW_WISH_GRID_TEST__ 时覆盖参数与暴露纯函数。
  const TEST_CONFIG = typeof window !== 'undefined' && window.__DW_WISH_GRID_TEST__
    ? window.__DW_WISH_GRID_TEST__
    : {};
  const configNumber = (value, fallback, min = 0) => (
    typeof value === 'number' && Number.isFinite(value) && value >= min ? value : fallback
  );

  const PAGE_CONCURRENCY = configNumber(TEST_CONFIG.pageConcurrency, 4, 1);
  const REQUEST_STAGGER_MS = configNumber(TEST_CONFIG.requestStaggerMs, 80);
  const MAX_PAGES = configNumber(TEST_CONFIG.maxPages, 500, 1);
  const REQUEST_TIMEOUT_MS = configNumber(TEST_CONFIG.requestTimeoutMs, 10000, 1);
  const FETCH_MAX_RETRIES = 1;
  const NETWORK_RETRY_DELAY_MS = configNumber(TEST_CONFIG.networkRetryDelayMs, 500);
  const HTTP_RETRY_DELAY_MS = configNumber(TEST_CONFIG.httpRetryDelayMs, 700);
  const RETRY_AFTER_MAX_MS = 10000;
  const LIST_READY_POLL_MS = configNumber(TEST_CONFIG.listReadyPollMs, 200, 1);
  const LIST_READY_TIMEOUT_MS = configNumber(TEST_CONFIG.listReadyTimeoutMs, 15000, 1);
  const LIST_START_DELAY_MS = 250;
  const STATUS_MESSAGE_MAX_LENGTH = 160;
  const CK_REFRESH_TTL_MS = configNumber(TEST_CONFIG.ckRefreshTtlMs, 5000);
  const VERIFY_RETRY_DELAY_MS = configNumber(TEST_CONFIG.verifyRetryDelayMs, 800);
  const SUBJECT_LINK_SELECTOR = '.pic a[href*="/subject/"], .info a[href*="/subject/"], a[href*="/subject/"]';
  const SUBJECT_TITLE_LINK_SELECTOR = '.dw-caption a[href*="/subject/"], .info .title a, .info a[href*="/subject/"], .title a';
  const STYLE_ID = 'dw-wish-grid-style';
  const TOOLBAR_ID = 'dw-wish-grid-toolbar';
  const SUBJECT_RESOURCES_ID = 'dw-subject-resources';
  const GRID_NOTICE_ID = 'dw-grid-notice';
  // 样式维护在 src/styles.css，scripts/build.mjs 构建时注入到下面的占位符。
  const STYLES = '__DW_WISH_GRID_STYLES__';
  // 局域网自建搜索站点（Alist / 小雅等）。默认关闭，公开版本不含任何内网地址。
  // 启用时设成站点对象，重新构建即可，例如：
  //   const LOCAL_SEARCH_SITE = {
  //     id: 'xiaoya',
  //     label: '小雅',
  //     url: 'http://192.168.1.10:5678/search?box={q}'
  //   };
  // 也可以不改源码，构建时用 LOCAL_SEARCH_URL / LOCAL_SEARCH_LABEL 注入。
  // 页面上的「搜索渠道」面板会把这些默认值作为初始列表，改动只存在本机浏览器。
  const LOCAL_SEARCH_SITE = null;

  const DEFAULT_SEARCH_SITES = Object.freeze([
    Object.freeze({ id: 'yuneu', label: '云易搜', url: 'https://so.yuneu.com/s/{q}.html' }),
    Object.freeze({ id: 'goupan', label: '狗盘', url: 'https://goupan.top/s/{q}.html' }),
    ...(LOCAL_SEARCH_SITE ? [Object.freeze(LOCAL_SEARCH_SITE)] : [])
  ]);
  const SITES_STORAGE_KEY = 'dw-search-sites';
  const MAX_SEARCH_SITES = 6;
  const SITES_DIALOG_ID = 'dw-sites-dialog';

  let searchSites = loadSearchSites();

  let grid = null;
  let statusText = null;
  let reloadButton = null;
  let loading = false;
  let runToken = 0;
  let loadedItems = 0;
  let retryState = null;
  let ckRefreshCache = null;
  let ckRefreshInFlight = null;
  const seen = new Set();
  const pageAnchors = new Map();
  const pendingStatusItems = new WeakSet();

  injectStyles();

  if (isSubjectPage) {
    installSubjectResources();
  } else {
    startListPage();
  }

  function startListPage() {
    let readyTimer = null;
    let timeoutTimer = null;

    const stopPolling = () => {
      if (readyTimer !== null) window.clearInterval(readyTimer);
      if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
      readyTimer = null;
      timeoutTimer = null;
    };

    const tryStart = () => {
      const candidate = document.querySelector('.grid-view');
      if (!candidate) return false;

      stopPolling();
      grid = candidate;
      grid.addEventListener('click', handleStatusActionClick);
      observeAddedItems(grid);
      document.body.classList.add('dw-wish-grid-mode');
      installToolbar();
      window.setTimeout(() => loadAllPages(), LIST_START_DELAY_MS);
      return true;
    };

    readyTimer = window.setInterval(tryStart, LIST_READY_POLL_MS);
    timeoutTimer = window.setTimeout(() => {
      stopPolling();
      if (!tryStart()) showGridMissingNotice();
    }, LIST_READY_TIMEOUT_MS);
  }

  function showGridMissingNotice() {
    if (document.getElementById(GRID_NOTICE_ID)) return;
    const container = document.getElementById('content') || document.body;
    if (!container) return;

    const notice = document.createElement('div');
    notice.id = GRID_NOTICE_ID;
    notice.className = 'dw-grid-notice';
    notice.setAttribute('role', 'status');

    const text = document.createElement('span');
    text.className = 'dw-grid-notice-text';
    text.textContent = '未找到收藏列表，网格未启用。可能尚未登录、页面仍在加载或豆瓣页面结构已变化；请确认已登录后刷新页面重试。';

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'dw-grid-notice-close';
    closeButton.textContent = '关闭';
    closeButton.setAttribute('aria-label', '关闭提示');
    closeButton.addEventListener('click', () => notice.remove());

    notice.append(text, closeButton);
    container.insertBefore(notice, container.firstChild);
    console.warn(`[豆瓣影视收藏网格] ${LIST_READY_TIMEOUT_MS / 1000} 秒内未找到 .grid-view，已停止初始化。`);
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLES;
    (document.head || document.documentElement).appendChild(style);
  }

  function installToolbar() {
    if (document.getElementById(TOOLBAR_ID) || !grid) return;

    const toolbar = document.createElement('div');
    toolbar.id = TOOLBAR_ID;

    const left = document.createElement('div');
    left.className = 'dw-toolbar-left';
    left.innerHTML = '<strong>豆瓣影视收藏 · 自适应网格</strong> <span class="dw-toolbar-status">准备加载全部…</span>';
    statusText = left.querySelector('.dw-toolbar-status');

    reloadButton = document.createElement('button');
    reloadButton.type = 'button';
    reloadButton.textContent = '重新加载全部';
    reloadButton.addEventListener('click', () => {
      if (retryState) {
        void retryFailedPages();
      } else {
        void loadAllPages();
      }
    });

    const sitesButton = document.createElement('button');
    sitesButton.type = 'button';
    sitesButton.className = 'dw-sites-toggle';
    sitesButton.textContent = '搜索渠道';
    sitesButton.addEventListener('click', openSearchSitesDialog);

    const actions = document.createElement('div');
    actions.className = 'dw-toolbar-actions';
    actions.append(sitesButton, reloadButton);

    toolbar.append(left, actions);
    grid.parentNode.insertBefore(toolbar, grid);
  }

  async function loadAllPages() {
    if (!grid || loading) return;

    loading = true;
    loadedItems = 0;
    seen.clear();
    pageAnchors.clear();
    retryState = null;
    const token = ++runToken;

    reloadButton.disabled = true;
    reloadButton.textContent = '加载中…';
    setStatus('正在读取第 1 页…');

    try {
      const firstUrl = pageUrl(0, 15);
      const firstDoc = await fetchPage(firstUrl);
      const firstItems = extractPageItems(firstDoc);
      if (firstItems.length === 0) {
        throw new Error('没有读取到条目，请确认已经登录豆瓣');
      }

      const pageSize = inferPageSize(firstDoc, firstItems);
      const results = [firstItems];
      const failures = [];
      let renderIndex = 0;
      let successfulPages = 1;
      let endReached = pageSize === 0 || firstItems.length < pageSize;

      const renderReadyPages = () => {
        while (renderIndex < results.length && results[renderIndex] !== undefined) {
          if (renderIndex === 0) grid.textContent = '';
          appendItems(results[renderIndex], renderIndex);
          renderIndex += 1;
        }
      };

      renderReadyPages();
      setStatus(`第 1 页已显示，正在四路并发加载其余页面… 已加载 ${loadedItems} 部`);

      let nextPageIndex = 1;
      const workerCount = Math.max(0, Math.min(PAGE_CONCURRENCY, MAX_PAGES - 1));
      const workers = Array.from({ length: workerCount }, (_, workerIndex) => (async () => {
        await delay(workerIndex * REQUEST_STAGGER_MS);
        while (!endReached && token === runToken && nextPageIndex < MAX_PAGES) {
          const pageIndex = nextPageIndex;
          nextPageIndex += 1;
          try {
            const doc = await fetchPage(pageUrl(pageIndex, pageSize));
            if (token !== runToken) return;
            successfulPages += 1;
            results[pageIndex] = extractPageItems(doc);
            if (results[pageIndex].length === 0) endReached = true;
            renderReadyPages();
            setStatus(`正在加载… 已完成 ${successfulPages} 页，已显示 ${loadedItems} 部`);
          } catch (error) {
            if (token !== runToken) return;
            console.error(`[豆瓣影视收藏网格] 第 ${pageIndex + 1} 页加载失败：`, error);
            failures.push({ pageIndex, error });
            results[pageIndex] = [];
            renderReadyPages();
          }
        }
      })());

      await Promise.all(workers);
      if (token !== runToken) return;
      renderReadyPages();

      if (failures.length > 0) {
        const failedIndexes = failures.map(({ pageIndex }) => pageIndex).sort((a, b) => a - b);
        retryState = { pageSize, failedIndexes, successfulPages, endReached };
        showPartialStatus(successfulPages, failedIndexes);
        return;
      }

      showCompleteStatus(successfulPages, endReached);
    } catch (error) {
      if (token !== runToken) return;

      console.error('[豆瓣影视收藏网格] 加载失败：', error);
      setStatus(`加载中断：${error.message || '未知错误'}。已显示 ${loadedItems} 部`, 'error');
      reloadButton.textContent = '重新尝试';
    } finally {
      if (token === runToken) {
        loading = false;
        reloadButton.disabled = false;
      }
    }
  }

  async function retryFailedPages() {
    if (!grid || loading || !retryState || retryState.failedIndexes.length === 0) return;

    const { pageSize, failedIndexes, successfulPages, endReached } = retryState;
    const pending = failedIndexes.slice().sort((a, b) => a - b);
    loading = true;
    retryState = null;
    const token = ++runToken;

    let completed = 0;
    let retriedSuccess = 0;
    let retryEndReached = endReached;
    const failures = [];

    reloadButton.disabled = true;
    reloadButton.textContent = '重试中…';
    setStatus(`正在重试失败的 ${pending.length} 页… 已完成 0/${pending.length} 页`);

    try {
      let next = 0;
      const workerCount = Math.max(1, Math.min(PAGE_CONCURRENCY, pending.length));
      const workers = Array.from({ length: workerCount }, (_, workerIndex) => (async () => {
        await delay(workerIndex * REQUEST_STAGGER_MS);
        while (next < pending.length) {
          if (token !== runToken) return;
          const pageIndex = pending[next];
          next += 1;
          try {
            const doc = await fetchPage(pageUrl(pageIndex, pageSize));
            if (token !== runToken) return;
            retriedSuccess += 1;
            completed += 1;
            const items = extractPageItems(doc);
            if (items.length === 0) retryEndReached = true;
            insertPageItems(pageIndex, items);
            setStatus(`正在重试失败的页面… 已完成 ${completed}/${pending.length} 页，已显示 ${loadedItems} 部`);
          } catch (error) {
            if (token !== runToken) return;
            completed += 1;
            console.error(`[豆瓣影视收藏网格] 第 ${pageIndex + 1} 页重试失败：`, error);
            failures.push({ pageIndex, error });
            setStatus(`正在重试失败的页面… 已完成 ${completed}/${pending.length} 页，已显示 ${loadedItems} 部`);
          }
        }
      })());

      await Promise.all(workers);
      if (token !== runToken) return;

      const nextSuccessfulPages = successfulPages + retriedSuccess;
      if (failures.length > 0) {
        const nextFailedIndexes = failures
          .map(({ pageIndex }) => pageIndex)
          .sort((a, b) => a - b);
        retryState = {
          pageSize,
          failedIndexes: nextFailedIndexes,
          successfulPages: nextSuccessfulPages,
          endReached: retryEndReached
        };
        showPartialStatus(nextSuccessfulPages, nextFailedIndexes);
        return;
      }

      showCompleteStatus(nextSuccessfulPages, retryEndReached);
    } finally {
      if (token === runToken) {
        loading = false;
        reloadButton.disabled = false;
      }
    }
  }

  function showPartialStatus(successfulPages, failedIndexes) {
    const failedPagesText = failedIndexes.map((index) => index + 1).join('、');
    setStatus(
      `部分完成：成功 ${successfulPages} 页，失败 ${failedIndexes.length} 页（第 ${failedPagesText} 页），已显示 ${loadedItems} 部。点「重试失败页」补齐。`,
      'warning'
    );
    reloadButton.textContent = '重试失败页';
  }

  function showCompleteStatus(successfulPages, endReached) {
    if (!endReached && successfulPages >= MAX_PAGES) {
      setStatus(`已加载到 ${MAX_PAGES} 页上限，共 ${loadedItems} 部，可能还有更多`, 'warning');
    } else {
      setStatus(`全部加载完成，共 ${loadedItems} 部`);
    }
    reloadButton.textContent = '刷新全部';
  }

  function pageUrl(pageIndex, pageSize) {
    const url = new URL(location.href);
    url.searchParams.set('start', String(pageIndex * pageSize));
    url.searchParams.set('mode', 'grid');
    return url.href;
  }

  function inferPageSize(doc, firstItems) {
    const nextLink = doc.querySelector('.paginator .next a[href]');
    if (nextLink) {
      try {
        const nextUrl = new URL(nextLink.getAttribute('href'), location.origin);
        const nextStart = Number(nextUrl.searchParams.get('start'));
        if (Number.isInteger(nextStart) && nextStart > 0) return nextStart;
      } catch (_) {
        // Fall back to the number of items on the first page.
      }
    }
    return firstItems.length;
  }

  function extractPageItems(doc) {
    const items = Array.from(doc.querySelectorAll('.grid-view .item, #grid-view .item'));
    const normalized = [];
    for (const sourceItem of items) {
      const item = document.importNode(sourceItem, true);
      normalizeItem(item);
      normalized.push(item);
    }
    return normalized;
  }

  function appendItems(items, pageIndex) {
    const fragment = document.createDocumentFragment();
    let firstAppended = null;
    for (const item of items) {
      const key = itemKey(item);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      fragment.appendChild(item);
      if (!firstAppended) firstAppended = item;
      loadedItems += 1;
    }
    if (firstAppended && pageIndex !== undefined && !pageAnchors.has(pageIndex)) {
      pageAnchors.set(pageIndex, firstAppended);
    }
    grid.appendChild(fragment);
  }

  function insertPageItems(pageIndex, items) {
    const appended = [];
    for (const item of items) {
      const key = itemKey(item);
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      appended.push(item);
    }
    if (appended.length === 0) return;

    const fragment = document.createDocumentFragment();
    for (const item of appended) fragment.appendChild(item);
    if (!pageAnchors.has(pageIndex)) pageAnchors.set(pageIndex, appended[0]);
    loadedItems += appended.length;

    let anchor = null;
    let anchorIndex = Infinity;
    for (const [index, element] of pageAnchors) {
      if (index > pageIndex && index < anchorIndex && element.isConnected) {
        anchor = element;
        anchorIndex = index;
      }
    }
    if (anchor) {
      grid.insertBefore(fragment, anchor);
    } else {
      grid.appendChild(fragment);
    }
  }

  async function fetchPage(url, attempt = 0) {
    let response;
    let html;
    try {
      ({ response, html } = await fetchWithTimeout(url, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'text/html,application/xhtml+xml' }
      }, async (result) => ({
        response: result,
        html: result.ok ? await result.text() : ''
      })));
    } catch (error) {
      if (attempt < FETCH_MAX_RETRIES) {
        await delay(NETWORK_RETRY_DELAY_MS);
        return fetchPage(url, attempt + 1);
      }
      throw error;
    }

    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable && attempt < FETCH_MAX_RETRIES) {
        await delay(retryAfterDelay(response, HTTP_RETRY_DELAY_MS));
        return fetchPage(url, attempt + 1);
      }
      throw new Error(`豆瓣返回 HTTP ${response.status}`);
    }

    if (/登录跳转|异常请求/.test(html) && !/grid-view/.test(html)) {
      throw new Error('豆瓣要求重新登录，请先登录后再刷新');
    }

    return new DOMParser().parseFromString(html, 'text/html');
  }

  function retryAfterDelay(response, fallbackMs) {
    const header = response.headers?.get?.('Retry-After');
    if (!header) return fallbackMs;
    const trimmed = header.trim();
    if (/^\d+$/.test(trimmed)) {
      return Math.min(Number(trimmed) * 1000, RETRY_AFTER_MAX_MS);
    }
    const dateMs = Date.parse(trimmed);
    if (Number.isFinite(dateMs)) {
      return Math.min(Math.max(dateMs - Date.now(), 0), RETRY_AFTER_MAX_MS);
    }
    return fallbackMs;
  }

  async function fetchWithTimeout(url, options, readResponse) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      return readResponse ? await readResponse(response) : response;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`请求超时（${REQUEST_TIMEOUT_MS / 1000} 秒未响应）`);
      }
      throw error;
    } finally {
      window.clearTimeout(timer);
    }
  }

  function normalizeItem(item) {
    const picLink = item.querySelector('.pic a[href*="/subject/"]');
    const titleLink = item.querySelector(SUBJECT_TITLE_LINK_SELECTOR);
    const ratingNode = item.querySelector('.rating_nums');
    const poster = item.querySelector('.pic img, img');
    const pic = item.querySelector('.pic');

    if (poster) {
      const src = poster.getAttribute('data-original') || poster.getAttribute('src');
      if (src) poster.setAttribute('src', src);
      poster.setAttribute('loading', 'lazy');
      poster.setAttribute('decoding', 'async');
    }

    const href = titleLink?.getAttribute('href') || picLink?.getAttribute('href') || '';
    const title = cleanText(titleLink?.textContent || poster?.getAttribute('alt') || '');
    const searchTitle = cleanText(titleLink?.querySelector('em')?.textContent || title);
    const rating = cleanText(ratingNode?.textContent || '');

    if (!title) return;
    item.classList.add('dw-wish-item');

    const movieId = extractMovieId(href) || itemKey(item);
    if (movieId) item.dataset.movieId = movieId;

    let caption = item.querySelector('.dw-caption');
    if (!caption) {
      caption = document.createElement('div');
      caption.className = 'dw-caption';
    } else {
      caption.replaceChildren();
    }

    const titleAnchor = document.createElement('a');
    titleAnchor.href = absoluteUrl(href);
    titleAnchor.textContent = title;
    titleAnchor.title = title;
    caption.appendChild(titleAnchor);

    if (rating) {
      const ratingText = document.createElement('span');
      ratingText.className = 'dw-rating';
      ratingText.textContent = rating;
      caption.appendChild(ratingText);
    }

    let badge = pic?.querySelector('.dw-status-badge');
    if (pic && !badge) {
      badge = document.createElement('span');
      badge.className = 'dw-status-badge';
      pic.appendChild(badge);
    }

    const actions = item.querySelector('.dw-status-actions') || createStatusActions();
    ensureSearchActions(actions, searchTitle);

    const info = item.querySelector('.info');
    if (info) {
      info.replaceWith(caption, actions);
    } else {
      if (!caption.isConnected) item.appendChild(caption);
      if (!actions.isConnected) item.appendChild(actions);
    }

    setItemStatus(item, listStatus);
  }

  function observeAddedItems(root) {
    const observer = new MutationObserver((mutations) => {
      const items = new Set();

      for (const mutation of mutations) {
        const targetElement = mutation.target instanceof Element
          ? mutation.target
          : mutation.target.parentElement;
        const pendingItem = targetElement?.closest?.('.item:not(.dw-wish-item)');
        if (pendingItem) items.add(pendingItem);
        for (const node of mutation.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches('.item:not(.dw-wish-item)')) items.add(node);
          for (const item of node.querySelectorAll('.item:not(.dw-wish-item)')) items.add(item);
        }
      }

      for (const item of items) {
        if (grid.contains(item)) normalizeItem(item);
      }
    });

    observer.observe(root, { childList: true, subtree: true, characterData: true });
    window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  }

  function ensureSearchActions(actions, title) {
    if (!actions) return;
    const keyword = primaryTitle(title);
    if (!keyword) return;

    let row = actions.querySelector('.dw-resource-actions');
    if (!row) {
      row = document.createElement('div');
      row.className = 'dw-resource-actions';
      const message = actions.querySelector('.dw-status-message');
      actions.insertBefore(row, message || null);
    }

    row.dataset.keyword = keyword;
    renderResourceLinks(row, keyword);
  }

  function renderResourceLinks(row, keyword) {
    const fragment = document.createDocumentFragment();
    for (const site of searchSites) {
      fragment.appendChild(createResourceLink(site, keyword));
    }
    row.replaceChildren(fragment);
  }

  function createResourceLink(site, keyword) {
    const link = document.createElement('a');
    link.className = 'dw-resource-link';
    link.dataset.site = site.id;
    link.href = siteHref(site, keyword);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = site.label;
    link.title = `在${site.label}搜索《${keyword}》`;
    link.setAttribute('aria-label', link.title);
    return link;
  }

  function loadSearchSites() {
    try {
      const saved = JSON.parse(localStorage.getItem(SITES_STORAGE_KEY) || 'null');
      if (Array.isArray(saved)) {
        const valid = saved.filter(isValidSearchSite).slice(0, MAX_SEARCH_SITES);
        // 空列表是有效配置（用户主动删光）；只有全部无效时才回退到默认值。
        if (saved.length === 0 || valid.length > 0) return valid;
      }
    } catch (_) {
      // 配置损坏时回退到默认渠道。
    }
    return DEFAULT_SEARCH_SITES.map((site) => ({ ...site }));
  }

  function isValidSearchSite(site) {
    return !!site
      && typeof site === 'object'
      && typeof site.id === 'string'
      && site.id.length > 0
      && typeof site.label === 'string'
      && site.label.trim().length > 0
      && typeof site.url === 'string'
      && /^https?:\/\//i.test(site.url)
      && site.url.includes('{q}');
  }

  function siteHref(site, keyword) {
    return site.url.split('{q}').join(encodeURIComponent(keyword));
  }

  function saveSearchSites(sites) {
    searchSites = sites.slice(0, MAX_SEARCH_SITES);
    try {
      localStorage.setItem(SITES_STORAGE_KEY, JSON.stringify(searchSites));
    } catch (_) {
      // 写入失败时仅在本次会话生效。
    }
    refreshSearchSites();
  }

  function resetSearchSites() {
    try {
      localStorage.removeItem(SITES_STORAGE_KEY);
    } catch (_) {
      // 忽略存储错误。
    }
    searchSites = DEFAULT_SEARCH_SITES.map((site) => ({ ...site }));
    refreshSearchSites();
  }

  function refreshSearchSites() {
    if (grid) {
      for (const item of grid.querySelectorAll('.item')) {
        const actions = item.querySelector('.dw-status-actions');
        if (!actions) continue;
        const row = actions.querySelector('.dw-resource-actions');
        if (row?.dataset.keyword) {
          renderResourceLinks(row, row.dataset.keyword);
        } else {
          const title = item.querySelector('.dw-caption a')?.textContent || '';
          ensureSearchActions(actions, title);
        }
      }
    }
    if (isSubjectPage) renderSubjectResources(true);
  }

  function openSearchSitesDialog() {
    closeSearchSitesDialog();

    const refs = buildSitesDialog();
    const state = { editingId: null };

    const syncFormMode = () => syncSitesFormMode(refs, state);
    const exitEditMode = () => exitSitesEditMode(refs, state);
    const renderList = () => renderSitesList(refs, state, {
      onEdit(site) {
        state.editingId = site.id;
        refs.labelInput.value = site.label;
        refs.urlInput.value = site.url;
        refs.error.textContent = '';
        syncFormMode();
        renderList();
        refs.labelInput.focus();
      },
      onRemove(site) {
        saveSearchSites(searchSites.filter((entry) => entry.id !== site.id));
        if (state.editingId === site.id) exitEditMode();
        renderList();
      }
    });

    refs.cancelButton.addEventListener('click', () => {
      exitEditMode();
      renderList();
    });

    refs.form.addEventListener('submit', (event) => {
      if (!handleSiteSubmit(event, refs, state)) return;
      exitEditMode();
      renderList();
    });

    refs.resetButton.addEventListener('click', () => {
      resetSearchSites();
      exitEditMode();
      renderList();
    });

    refs.overlay.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (state.editingId === null) {
        closeSearchSitesDialog();
        return;
      }
      exitEditMode();
      renderList();
    });

    (document.body || document.documentElement).appendChild(refs.overlay);
    renderList();
    syncFormMode();
    refs.labelInput.focus();
  }

  function buildSitesDialog() {
    const overlay = document.createElement('div');
    overlay.id = SITES_DIALOG_ID;
    overlay.className = 'dw-sites-overlay';
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeSearchSitesDialog();
    });

    const panel = document.createElement('div');
    panel.className = 'dw-sites-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '资源搜索渠道');

    const head = document.createElement('div');
    head.className = 'dw-sites-head';
    const heading = document.createElement('h2');
    heading.textContent = '资源搜索渠道';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'dw-sites-close';
    closeButton.textContent = '关闭';
    closeButton.addEventListener('click', closeSearchSitesDialog);
    head.append(heading, closeButton);

    const list = document.createElement('div');
    list.className = 'dw-sites-list';

    const form = document.createElement('form');
    form.className = 'dw-sites-form';
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.name = 'label';
    labelInput.placeholder = '名称，例如 小雅';
    labelInput.setAttribute('aria-label', '渠道名称');
    const urlInput = document.createElement('input');
    urlInput.type = 'text';
    urlInput.name = 'url';
    urlInput.placeholder = '搜索地址，用 {q} 表示关键词';
    urlInput.setAttribute('aria-label', '搜索地址');
    const addButton = document.createElement('button');
    addButton.type = 'submit';
    addButton.textContent = '添加';
    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'dw-sites-cancel';
    cancelButton.textContent = '取消';
    cancelButton.hidden = true;
    const error = document.createElement('p');
    error.className = 'dw-sites-error';
    error.setAttribute('role', 'alert');

    const foot = document.createElement('div');
    foot.className = 'dw-sites-foot';
    const resetButton = document.createElement('button');
    resetButton.type = 'button';
    resetButton.className = 'dw-sites-reset';
    resetButton.textContent = '恢复默认';
    const hint = document.createElement('span');
    hint.className = 'dw-sites-hint';
    hint.textContent = '配置保存在本机浏览器，只对当前豆瓣域名生效。';
    foot.append(resetButton, hint);

    form.append(labelInput, urlInput, addButton, cancelButton, error);
    panel.append(head, list, form, foot);
    overlay.appendChild(panel);

    return { overlay, panel, list, form, labelInput, urlInput, addButton, cancelButton, error, resetButton };
  }

  function syncSitesFormMode(refs, state) {
    const editing = state.editingId !== null;
    refs.form.classList.toggle('dw-sites-form-editing', editing);
    refs.addButton.textContent = editing ? '保存修改' : '添加';
    refs.cancelButton.hidden = !editing;
  }

  function exitSitesEditMode(refs, state) {
    state.editingId = null;
    refs.labelInput.value = '';
    refs.urlInput.value = '';
    refs.error.textContent = '';
    syncSitesFormMode(refs, state);
  }

  function renderSitesList(refs, state, handlers) {
    refs.list.textContent = '';
    if (searchSites.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'dw-sites-empty';
      empty.textContent = '还没有渠道，在下面添加一个。';
      refs.list.appendChild(empty);
    }

    for (const site of searchSites) {
      const row = document.createElement('div');
      row.className = 'dw-sites-row';
      if (site.id === state.editingId) row.classList.add('dw-sites-row-editing');
      const name = document.createElement('span');
      name.className = 'dw-sites-name';
      name.textContent = site.label;
      const host = document.createElement('span');
      host.className = 'dw-sites-host';
      host.textContent = siteHost(site.url);
      const editButton = document.createElement('button');
      editButton.type = 'button';
      editButton.className = 'dw-sites-edit';
      editButton.textContent = '编辑';
      editButton.setAttribute('aria-label', `编辑${site.label}`);
      editButton.addEventListener('click', () => handlers.onEdit(site));
      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'dw-sites-remove';
      removeButton.textContent = '移除';
      removeButton.setAttribute('aria-label', `移除${site.label}`);
      removeButton.addEventListener('click', () => handlers.onRemove(site));
      row.append(name, host, editButton, removeButton);
      refs.list.appendChild(row);
    }
  }

  function validateSearchSiteForm(label, url, editingId) {
    if (!label) return '请填写名称。';
    if (!/^https?:\/\//i.test(url)) return '地址必须以 http:// 或 https:// 开头。';
    if (!url.includes('{q}')) return '地址里要用 {q} 占位关键词。';
    if (editingId === null && searchSites.length >= MAX_SEARCH_SITES) {
      return `最多 ${MAX_SEARCH_SITES} 个渠道。`;
    }
    if (searchSites.some((site) => site.label === label && site.id !== editingId)) {
      return '已经有一个同名渠道了。';
    }
    return '';
  }

  function handleSiteSubmit(event, refs, state) {
    event.preventDefault();
    const label = refs.labelInput.value.trim();
    const url = refs.urlInput.value.trim();
    const errorMessage = validateSearchSiteForm(label, url, state.editingId);
    if (errorMessage) {
      refs.error.textContent = errorMessage;
      return false;
    }

    if (state.editingId === null) {
      saveSearchSites([...searchSites, { id: `custom-${Date.now()}`, label, url }]);
    } else {
      saveSearchSites(searchSites.map((site) => (
        site.id === state.editingId ? { ...site, label, url } : site
      )));
    }
    return true;
  }

  function closeSearchSitesDialog() {
    document.getElementById(SITES_DIALOG_ID)?.remove();
  }

  function siteHost(url) {
    try {
      return new URL(url.replace('{q}', 'test')).host;
    } catch (_) {
      return url;
    }
  }

  function installSubjectResources() {
    const content = document.getElementById('content') || document.body;
    renderSubjectResources();
    observeSubjectResources(content);
  }

  function renderSubjectResources(force = false) {
    const heading = document.querySelector('#content h1');
    const headingText = heading?.querySelector('[property="v:itemreviewed"]')?.textContent || '';
    const pageTitle = preferredPageTitle(headingText);
    const title = pageTitle
      ? primaryTitle(pageTitle)
      : trimOriginalTitle(primaryTitle(headingText));
    if (!heading || !title) return false;

    const existing = document.getElementById(SUBJECT_RESOURCES_ID);
    if (!force && existing?.dataset.keyword === title) {
      if (existing.previousElementSibling !== heading) {
        heading.insertAdjacentElement('afterend', existing);
      }
      return true;
    }

    existing?.remove();

    const panel = document.createElement('div');
    panel.id = SUBJECT_RESOURCES_ID;
    panel.dataset.keyword = title;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', '资源搜索');

    const label = document.createElement('span');
    label.className = 'dw-subject-resources-label';
    label.textContent = '资源搜索：';
    panel.appendChild(label);

    for (const site of searchSites) {
      panel.appendChild(createResourceLink(site, title));
    }

    const manageButton = document.createElement('button');
    manageButton.type = 'button';
    manageButton.className = 'dw-sites-toggle';
    manageButton.textContent = '管理渠道';
    manageButton.addEventListener('click', openSearchSitesDialog);
    panel.appendChild(manageButton);

    heading.insertAdjacentElement('afterend', panel);
    return true;
  }

  function observeSubjectResources(content) {
    let scheduled = false;
    let boundHeading = null;
    let boundParent = null;
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(() => {
        scheduled = false;
        renderSubjectResources();
        bindTargets();
      });
    });

    const bindTargets = () => {
      const heading = document.querySelector('#content h1');
      const parent = heading?.parentNode || content;
      if (heading === boundHeading && parent === boundParent) return;

      observer.disconnect();
      if (heading) {
        observer.observe(heading, { childList: true, subtree: true, characterData: true });
        observer.observe(parent, { childList: true });
      } else {
        observer.observe(content, { childList: true, subtree: true });
      }
      boundHeading = heading;
      boundParent = parent;
    };

    bindTargets();
    window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  }

  function preferredPageTitle(value) {
    const heading = cleanText(value);
    const pageTitle = cleanText(document.title).replace(PAGE_TITLE_SUFFIX, '');
    return pageTitle && heading.startsWith(pageTitle) ? pageTitle : '';
  }

  function primaryTitle(value) {
    const title = cleanText(value);
    if (!title) return '';

    const [firstSegment] = title.split(TITLE_SEPARATOR);
    return cleanText(firstSegment);
  }

  // 只有回退到 h1 原文时才需要处理“中文名 原名”，h1 形如
  // “鱿鱼游戏 第一季 오징어 게임”，用空格拼接中文名和原名。
  function trimOriginalTitle(title) {
    const words = title.split(' ');
    let prefixHasHan = HAN_CHARACTER.test(words[0] || '');

    for (let index = 1; index < words.length; index += 1) {
      if (prefixHasHan && isForeignTitleWord(words[index])) {
        return trimTrailingNonHan(words.slice(0, index));
      }
      prefixHasHan ||= HAN_CHARACTER.test(words[index]);
    }

    return title;
  }

  // 假名、韩文、西里尔等文字出现即视为原名；拉丁词只在完全不含汉字时才算，
  // 以免把“进击的巨人 第三季 Part.2”“高达 G之复国运动”截断。
  function isForeignTitleWord(word) {
    return KANA_HANGUL_OR_OTHER.test(word) ||
      (LATIN_LETTER.test(word) && !HAN_CHARACTER.test(word));
  }

  // “2001太空漫游 2001: A Space Odyssey”会在“A”处截断，再清掉结尾的“2001:”。
  function trimTrailingNonHan(words) {
    let end = words.length;
    while (end > 1 && !HAN_CHARACTER.test(words[end - 1])) {
      end -= 1;
    }
    return words.slice(0, end).join(' ');
  }

  function itemKey(item) {
    const link = item.querySelector(SUBJECT_LINK_SELECTOR);
    return extractMovieId(link?.getAttribute('href') || '');
  }

  function extractMovieId(href) {
    const match = /\/subject\/(\d+)/.exec(String(href || ''));
    return match ? match[1] : '';
  }

  function subjectUrl(movieId) {
    return new URL(`/subject/${movieId}/`, location.origin);
  }

  function interestUrl(movieId) {
    return new URL(`/j/subject/${movieId}/interest`, location.origin);
  }

  function absoluteUrl(href) {
    try {
      return new URL(href, location.origin).href;
    } catch (_) {
      return location.href;
    }
  }

  function createStatusActions() {
    const actions = document.createElement('div');
    actions.className = 'dw-status-actions';

    for (const status of STATUS_ORDER) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dw-status-action';
      button.dataset.status = status;
      button.textContent = STATUS_LABELS[status];
      button.setAttribute('aria-label', `标记为${STATUS_LABELS[status]}`);
      button.setAttribute('aria-pressed', 'false');
      actions.appendChild(button);
    }

    const message = document.createElement('div');
    message.className = 'dw-status-message';
    message.setAttribute('aria-live', 'polite');
    message.setAttribute('role', 'status');
    actions.appendChild(message);

    return actions;
  }

  function setItemStatus(item, status) {
    if (!STATUS_LABELS[status]) return;

    item.dataset.dwStatus = status;

    const badge = item.querySelector('.dw-status-badge');
    if (badge) {
      badge.dataset.status = status;
      badge.textContent = STATUS_LABELS[status];
    }

    for (const button of item.querySelectorAll('.dw-status-action[data-status]')) {
      button.setAttribute('aria-pressed', button.dataset.status === status ? 'true' : 'false');
    }
  }

  function setStatusMessage(item, text, state = '') {
    const message = item.querySelector('.dw-status-message');
    if (!message) return;

    message.textContent = text;
    if (state) {
      message.dataset.state = state;
    } else {
      delete message.dataset.state;
    }
  }

  function setStatusButtonsBusy(item, busy) {
    for (const button of item.querySelectorAll('.dw-status-action')) {
      button.disabled = busy;
    }
    if (busy) {
      item.dataset.dwStatusPending = 'true';
    } else {
      delete item.dataset.dwStatusPending;
    }
  }

  function handleStatusActionClick(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const button = target.closest('.dw-status-action');
    if (!button || !grid?.contains(button)) return;

    event.preventDefault();
    event.stopPropagation();

    const item = button.closest('.grid-view .item');
    const targetStatus = button.dataset.status;
    if (!item || !STATUS_LABELS[targetStatus] || pendingStatusItems.has(item)) return;

    const currentStatus = item.dataset.dwStatus || listStatus;
    if (currentStatus === targetStatus) return;

    void updateDoubanStatus(item, targetStatus);
  }

  async function updateDoubanStatus(item, targetStatus) {
    const movieId = item.dataset.movieId || itemKey(item);
    if (!movieId) {
      setStatusMessage(item, '无法识别影片 ID，请刷新页面后重试。', 'error');
      return;
    }

    pendingStatusItems.add(item);
    setStatusButtonsBusy(item, true);
    setStatusMessage(item, `正在标记为「${STATUS_LABELS[targetStatus]}」…`, 'pending');

    try {
      const infoUrl = interestUrl(movieId);
      infoUrl.searchParams.set('interest', targetStatus);

      let info;
      await fetchWithTimeout(infoUrl.href, {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest'
        }
      }, async (infoResponse) => {
        assertDoubanResponse(infoResponse, '读取状态表单');
        try {
          info = await infoResponse.json();
        } catch (_) {
          throw new Error('豆瓣返回了无法识别的状态表单，可能是登录已过期');
        }
      });

      if (!info || typeof info.html !== 'string' || !info.html.trim()) {
        throw new Error('豆瓣没有返回可用的状态表单');
      }

      const formDoc = new DOMParser().parseFromString(info.html, 'text/html');
      const form = formDoc.querySelector('form');
      if (!form) throw new Error('状态表单缺少提交地址，请稍后重试');

      const formData = new FormData(form);
      formData.set('interest', targetStatus);
      formData.delete('share-shuo');
      if (targetStatus === 'wish') formData.set('rating', '');

      let ck = readFormCk(form) || extractCkFromHtml(info.html) || readCookie('ck');
      if (!ck) ck = await fetchCkFromSubjectPage(movieId);
      if (!ck) throw new Error('状态表单缺少 ck 校验值，请刷新页面后重试');
      formData.set('ck', ck);

      const body = formDataToSearchParams(formData);

      const action = form.getAttribute('action') || `/j/subject/${movieId}/interest`;
      const submitUrl = new URL(action, location.origin);
      if (submitUrl.origin !== location.origin) {
        throw new Error('状态表单提交地址异常，已取消操作');
      }

      let submitResult = await postInterestForm(movieId, submitUrl, body);
      if (submitResult.response.status === 403) {
        const refreshedCk = await refreshCkShared(movieId);
        if (refreshedCk && refreshedCk !== ck) {
          body.set('ck', refreshedCk);
          submitResult = await postInterestForm(movieId, submitUrl, body);
        }
      }
      assertDoubanResponse(submitResult.response, '提交状态');
      assertSubmitPayload(submitResult.text, targetStatus);

      let verifiedStatus = await verifyCurrentStatus(movieId);
      if (verifiedStatus && verifiedStatus !== targetStatus) {
        await delay(VERIFY_RETRY_DELAY_MS);
        verifiedStatus = await verifyCurrentStatus(movieId);
      }

      if (verifiedStatus && verifiedStatus !== targetStatus) {
        console.warn('[豆瓣影视收藏网格] 状态已提交，但复核仍显示旧状态：', verifiedStatus);
        setItemStatus(item, targetStatus);
        setStatusMessage(item, '已提交，待刷新确认，请刷新页面核对最新状态。', 'warning');
        return;
      }

      setItemStatus(item, targetStatus);
      setStatusMessage(
        item,
        verifiedStatus === targetStatus ? '状态已更新并确认。' : '状态已提交，请刷新页面确认。',
        'success'
      );
    } catch (error) {
      console.error('[豆瓣影视收藏网格] 状态更新失败：', error);
      const message = cleanText(error?.message || '未知错误').slice(0, STATUS_MESSAGE_MAX_LENGTH);
      setStatusMessage(item, `更新失败：${message}`, 'error');
    } finally {
      pendingStatusItems.delete(item);
      setStatusButtonsBusy(item, false);
    }
  }

  function readFormCk(form) {
    const input = form?.querySelector('input[name="ck"]');
    return cleanText(input?.value || '');
  }

  function extractCkFromHtml(html) {
    if (!html) return '';

    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    for (const node of doc.querySelectorAll('[data-ck]')) {
      const value = cleanText(node.getAttribute('data-ck') || '');
      if (value) return value;
    }
    for (const node of doc.querySelectorAll('input[name="ck"], meta[name="ck"]')) {
      const value = cleanText(node.getAttribute('value') || node.getAttribute('content') || '');
      if (value) return value;
    }

    const fromUrl = String(html).match(/[?&]ck=([A-Za-z0-9_-]+)/i);
    return fromUrl?.[1] || '';
  }

  function readCookie(name) {
    const prefix = `${name}=`;
    for (const part of document.cookie.split(';')) {
      const value = part.trim();
      if (!value.startsWith(prefix)) continue;
      const raw = value.slice(prefix.length).replace(/^"|"$/g, '');
      try {
        return decodeURIComponent(raw);
      } catch (_) {
        return raw;
      }
    }
    return '';
  }

  async function fetchCkFromSubjectPage(movieId) {
    const pageUrl = subjectUrl(movieId);
    return fetchWithTimeout(pageUrl.href, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    }, async (response) => {
      assertDoubanResponse(response, '读取影片页面');
      return extractCkFromHtml(await response.text());
    });
  }

  function refreshCkShared(movieId) {
    const now = Date.now();
    if (ckRefreshCache && now - ckRefreshCache.at < CK_REFRESH_TTL_MS) {
      return Promise.resolve(ckRefreshCache.ck);
    }
    if (!ckRefreshInFlight) {
      ckRefreshInFlight = fetchCkFromSubjectPage(movieId)
        .catch(() => '')
        .then((value) => {
          if (value) ckRefreshCache = { ck: value, at: Date.now() };
          ckRefreshInFlight = null;
          return value;
        });
    }
    return ckRefreshInFlight;
  }

  function formDataToSearchParams(formData) {
    const body = new URLSearchParams();
    for (const [name, value] of formData) {
      if (name === 'share-shuo') continue;
      body.append(name, typeof value === 'string' ? value : value.name);
    }
    return body;
  }

  function postInterestForm(movieId, submitUrl, body) {
    const pageUrl = subjectUrl(movieId);
    return fetchWithTimeout(submitUrl.href, {
      method: 'POST',
      credentials: 'same-origin',
      mode: 'same-origin',
      cache: 'no-store',
      referrer: pageUrl.href,
      headers: {
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: body.toString()
    }, async (response) => ({
      response,
      text: await response.text()
    }));
  }

  async function verifyCurrentStatus(movieId) {
    try {
      const infoUrl = interestUrl(movieId);
      infoUrl.searchParams.set('_', Date.now().toString());
      return await fetchWithTimeout(infoUrl.href, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest'
        }
      }, async (response) => {
        assertDoubanResponse(response, '复核状态');
        return readInterestStatus(await response.json());
      });
    } catch (error) {
      console.warn('[豆瓣影视收藏网格] 状态已提交，但暂时无法复核：', error);
      return null;
    }
  }

  function readInterestStatus(payload) {
    if (!payload || typeof payload !== 'object') return null;
    if (STATUS_LABELS[payload.interest_status]) return payload.interest_status;
    if (typeof payload.html !== 'string') return null;

    const doc = new DOMParser().parseFromString(payload.html, 'text/html');
    const checked = doc.querySelector('input[name="interest"]:checked, input[name="interest"][checked]');
    return STATUS_LABELS[checked?.value] ? checked.value : null;
  }

  function assertDoubanResponse(response, stage) {
    if (response.type === 'opaque' || response.type === 'opaqueredirect') {
      throw new Error(`${stage}被安全验证拦截，请刷新页面并确认已登录`);
    }
    if (!response.ok) {
      throw new Error(`${stage}失败（HTTP ${response.status}）`);
    }

    let responseUrl;
    try {
      responseUrl = new URL(response.url || location.href);
    } catch (_) {
      return;
    }

    if (
      responseUrl.hostname === 'sec.douban.com' ||
      responseUrl.hostname === 'accounts.douban.com' ||
      /登录|signin|passport/i.test(responseUrl.pathname)
    ) {
      throw new Error('豆瓣要求重新登录或安全验证，请刷新页面后重试');
    }
  }

  function assertSubmitPayload(text, targetStatus) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return;

    let payload = null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        payload = JSON.parse(trimmed);
      } catch (_) {
        throw new Error('豆瓣返回了无法识别的提交结果');
      }
    }

    if (payload && !Array.isArray(payload)) {
      const apiError = cleanText(payload.error || payload.err || payload.message || '');
      if (apiError && /失败|错误|异常|登录|验证|invalid|error/i.test(apiError)) {
        throw new Error(apiError);
      }
      if (payload.r !== undefined && ![0, '0', true, 'true'].includes(payload.r)) {
        throw new Error(cleanText(payload.msg || payload.message || '豆瓣未接受状态修改'));
      }
      if (payload.ok === false || payload.success === false) {
        throw new Error(cleanText(payload.msg || payload.message || '豆瓣未接受状态修改'));
      }
      if (payload.interest_status && payload.interest_status !== targetStatus) {
        throw new Error('豆瓣返回的状态与目标不一致');
      }
    }

    if (
      /<html|<body|<!doctype/i.test(trimmed) &&
      /登录跳转|异常请求|安全验证|sec\.douban\.com|验证码/.test(trimmed)
    ) {
      throw new Error('豆瓣要求重新登录或安全验证，请刷新页面后重试');
    }
  }

  function cleanText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function setStatus(text, state = '') {
    if (!statusText) return;
    statusText.textContent = text;
    statusText.dataset.state = state;
  }

  function delay(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  if (TEST_CONFIG.expose) {
    window.__dwWishGridTest = Object.freeze({
      primaryTitle,
      isValidSearchSite,
      validateSearchSiteForm,
      readCookie,
      readInterestStatus,
      trimOriginalTitle,
      isForeignTitleWord,
      trimTrailingNonHan,
      siteHref,
      siteHost,
      retryAfterDelay
    });
  }
})();
