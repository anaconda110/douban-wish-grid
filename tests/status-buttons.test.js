const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const userScript = fs.readFileSync(
  path.resolve(__dirname, '..', 'dist', 'douban-wish-grid.user.js'),
  'utf8'
);
const primaryTitle = '赘婿·龙蛇篇';
const encodedTitle = encodeURIComponent(primaryTitle);
const expectedResources = [
  {
    site: 'yuneu',
    label: '云易搜',
    href: `https://so.yuneu.com/s/${encodedTitle}.html`
  },
  {
    site: 'goupan',
    label: '狗盘',
    href: `https://goupan.top/s/${encodedTitle}.html`
  }
];

function expectedLinksFor(title) {
  const keyword = encodeURIComponent(title);
  return [
    {
      site: 'yuneu',
      label: '云易搜',
      href: `https://so.yuneu.com/s/${keyword}.html`,
      target: '_blank',
      rel: 'noopener noreferrer'
    },
    {
      site: 'goupan',
      label: '狗盘',
      href: `https://goupan.top/s/${keyword}.html`,
      target: '_blank',
      rel: 'noopener noreferrer'
    }
  ];
}

function parseUrlEncoded(body) {
  return Object.fromEntries(new URLSearchParams(body));
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const apiGets = [];
  const posts = [];
  const statuses = new Map([
    ['1292052', 'wish'],
    ['1292053', 'wish']
  ]);
  const postAttempts = new Map();
  const listRequestStarts = [];
  const failListStarts = new Set();
  const transientListFailures = new Map();
  const emptyListStarts = new Set();
  const hangInterestGetMovieIds = new Set();
  const staleVerifies = new Map();
  let hangNextGridRequest = false;
  let missingGridNext = false;
  let refreshCkGets = 0;

  const defaultTestConfig = {
    maxPages: 6,
    pageConcurrency: 4,
    requestStaggerMs: 0,
    networkRetryDelayMs: 10,
    httpRetryDelayMs: 10,
    requestTimeoutMs: 500,
    expose: true
  };

  async function loadUserScript(overrides = {}) {
    const config = { ...defaultTestConfig, ...overrides };
    await page.evaluate((settings) => {
      window.__DW_WISH_GRID_TEST__ = settings;
    }, config);
    await page.addScriptTag({ content: userScript });
  }

  const basePage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣想看</title></head>
<body><div id="content"><div class="grid-view"></div><div class="paginator"></div></div></body></html>`;

  const missingGridPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>我的豆瓣</title></head>
<body><div id="content"><h1>我的豆瓣 · 影视收藏</h1><div class="article">收藏列表区域</div></div></body></html>`;

  const itemPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣想看</title></head>
<body><div id="content"><div class="grid-view">
  <div class="item">
    <div class="pic"><a href="https://movie.douban.com/subject/1292052/"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="测试影片"></a></div>
    <div class="info"><div class="title"><a href="https://movie.douban.com/subject/1292052/">赘婿·龙蛇篇 / 赘婿 第二季 / 赘婿 动画版第二季</a></div><span class="rating_nums">9.0</span></div>
  </div>
  <div class="item">
    <div class="pic"><a href="https://movie.douban.com/subject/4006470/"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="フェアリーテイル"></a></div>
    <div class="info"><div class="title"><a href="https://movie.douban.com/subject/4006470/"><em>妖精的尾巴 / フェアリーテイル</em> / Fairy Tail</a></div><span class="rating_nums">9.2</span></div>
  </div>
  <div class="item">
    <div class="pic"><a href="https://movie.douban.com/subject/4006471/"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Born for the Spotlight"></a></div>
    <div class="info"><div class="title"><a href="https://movie.douban.com/subject/4006471/"><em>影后／Born for the Spotlight</em> / 其他译名</a></div><span class="rating_nums">8.4</span></div>
  </div>
  <div class="item">
    <div class="pic"><a href="https://movie.douban.com/subject/4006472/"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="進撃の巨人 Season 3 Part.2"></a></div>
    <div class="info"><div class="title"><a href="https://movie.douban.com/subject/4006472/"><em>进击的巨人 第三季 Part.2 / 進撃の巨人 Season 3 Part.2</em></a></div><span class="rating_nums">9.6</span></div>
  </div>
  <div class="item">
    <div class="pic"><a href="https://movie.douban.com/subject/9999999/"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt=""></a></div>
    <div class="info"><div class="title"><a href="https://movie.douban.com/subject/9999999/"></a></div></div>
  </div>
</div><div class="paginator"></div></div></body></html>`;

  const subjectPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>赘婿·龙蛇篇 (豆瓣)</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">赘婿·龙蛇篇</span> <span class="year">(2025)</span></h1>
<div class="article">剧情简介</div></div></body></html>`;

  const subjectFixtures = {
    '37191789': subjectPage,
    '34812928': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>鱿鱼游戏 第一季（豆瓣）</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">鱿鱼游戏 第一季 오징어 게임</span> <span class="year">(2021)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '1292226': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>2001太空漫游 (豆瓣)</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">2001太空漫游 2001: A Space Odyssey</span> <span class="year">(1968)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '35593344': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣电影</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">奥本海默 Oppenheimer</span> <span class="year">(2023)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '30445924': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣电影</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">1/2的魔法 Onward</span> <span class="year">(2020)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '99999999': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣电影</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">2001太空漫游 2001: A Space Odyssey</span> <span class="year">(1968)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '99999998': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣电影</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">The Shawshank Redemption</span> <span class="year">(1994)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '30293292': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>进击的巨人 第三季 Part.2 (豆瓣)</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">进击的巨人 第三季 Part.2 進撃の巨人 Season 3 Part.2</span> <span class="year">(2019)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '19897541': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>机动战士高达 THE ORIGIN Ⅰ 青瞳的卡斯巴尔 (豆瓣)</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">机动战士高达 THE ORIGIN Ⅰ 青瞳的卡斯巴尔 機動戦士ガンダム THE ORIGIN Ⅰ 青い瞳のキャスバル</span> <span class="year">(2015)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '99999997': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>豆瓣电影</title></head>
<body><div id="content"><h1><span property="v:itemreviewed">高达 G之复国运动 Gのレコンギスタ</span> <span class="year">(2014)</span></h1>
<div class="article">剧情简介</div></div></body></html>`,
    '88888888': `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>迟到详情 (豆瓣)</title></head>
<body><div id="content"><div class="article">标题稍后出现</div></div></body></html>`
  };

  await page.route('https://movie.douban.com/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    const isListPage =
      /^\/mine\/?$/.test(url.pathname) ||
      /^\/people\/[^/]+\/(?:wish|do|collect)\/?$/.test(url.pathname);
    if (isListPage && request.method() === 'GET') {
      const wantsGrid = url.searchParams.get('mode') === 'grid';
      if (!wantsGrid && missingGridNext) {
        missingGridNext = false;
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: missingGridPage
        });
        return;
      }
      if (wantsGrid) {
        const start = url.searchParams.get('start') || '';
        listRequestStarts.push(start);
        if (hangNextGridRequest && start === '0') {
          hangNextGridRequest = false;
          await new Promise((resolve) => setTimeout(resolve, 1200));
          try {
            await route.fulfill({
              status: 200,
              contentType: 'text/html; charset=utf-8',
              body: itemPage
            });
          } catch (_) {
            // 请求超时后已被浏览器中止，忽略迟到的响应。
          }
          return;
        }
        if (failListStarts.has(start)) {
          await route.fulfill({ status: 500, body: 'server error' });
          return;
        }
        if (transientListFailures.get(start) > 0) {
          transientListFailures.set(start, transientListFailures.get(start) - 1);
          await route.fulfill({
            status: 429,
            headers: { 'Retry-After': '0' },
            body: 'rate limited'
          });
          return;
        }
        if (emptyListStarts.has(start)) {
          await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: basePage
          });
          return;
        }
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: wantsGrid ? itemPage : basePage
      });
      return;
    }

    const interestMatch = /^\/j\/subject\/(\d+)\/interest$/.exec(url.pathname);
    if (interestMatch && request.method() === 'GET') {
      const movieId = interestMatch[1];
      const currentStatus = statuses.get(movieId) || 'wish';
      apiGets.push({ movieId, url: request.url() });
      if (url.searchParams.has('_') && staleVerifies.has(movieId)) {
        const stale = staleVerifies.get(movieId);
        stale.remaining -= 1;
        if (stale.remaining <= 0) staleVerifies.delete(movieId);
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ interest_status: stale.status, tags: [] })
        });
        return;
      }
      if (hangInterestGetMovieIds.has(movieId)) {
        hangInterestGetMovieIds.delete(movieId);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        try {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        } catch (_) {
          // 请求超时后已被浏览器中止，忽略迟到的响应。
        }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 180));
      const html = `<form action="/j/subject/${movieId}/interest" method="post">
        <input type="hidden" name="ck" value="abc">
        <input name="interest" value="wish">
        <input name="rating" value="8">
        <input name="comment" value="保留评论">
        <input name="tags" value="test">
        <input type="hidden" name="share-shuo" value="douban">
      </form>`;
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ interest_status: currentStatus, tags: [], html })
      });
      return;
    }

    const subjectMatch = /^\/subject\/(\d+)\/$/.exec(url.pathname);
    if (subjectMatch && request.method() === 'GET') {
      const fixture = subjectFixtures[subjectMatch[1]];
      if (fixture) {
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: fixture
        });
        return;
      }

      refreshCkGets += 1;
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<html><head><meta name="ck" content="refreshed-${subjectMatch[1]}"></head><body></body></html>`
      });
      return;
    }

    if (interestMatch && request.method() === 'POST') {
      const movieId = interestMatch[1];
      const bodyText = request.postDataBuffer()?.toString('utf8') || '';
      const fields = parseUrlEncoded(bodyText);
      const attempt = (postAttempts.get(movieId) || 0) + 1;
      postAttempts.set(movieId, attempt);
      posts.push({
        movieId,
        url: request.url(),
        body: bodyText,
        contentType: request.headers()['content-type'] || '',
        fields
      });
      await new Promise((resolve) => setTimeout(resolve, 180));
      if (movieId === '1292052' && fields.interest === 'do') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ error: '模拟失败 <img src=x onerror=alert(1)>' })
        });
      } else if (['1292053', '1292055', '1292056'].includes(movieId) && attempt === 1) {
        await route.fulfill({
          status: 403,
          contentType: 'text/plain; charset=utf-8',
          body: 'forbidden'
        });
      } else {
        statuses.set(movieId, fields.interest);
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ r: 0, interest_status: fields.interest })
        });
      }
      return;
    }

    await route.fulfill({ status: 404, body: 'not found' });
  });

  page.on('pageerror', (error) => {
    throw new Error(`页面脚本异常: ${error.message}`);
  });

  const listCases = [
    ['https://movie.douban.com/mine?status=wish', 'wish'],
    ['https://movie.douban.com/mine?status=do', 'do'],
    ['https://movie.douban.com/mine?status=collect', 'collect'],
    ['https://movie.douban.com/people/test/wish', 'wish'],
    ['https://movie.douban.com/people/test/do', 'do'],
    ['https://movie.douban.com/people/test/collect', 'collect']
  ];
  const statusLabels = { wish: '想看', do: '在看', collect: '看过' };
  const matrixResults = [];

  for (const [url, status] of listCases) {
    await page.goto(url);
    await loadUserScript();
    await page.waitForSelector('.item .dw-status-actions');

    const card = await page.evaluate(() => {
      const item = document.querySelector('.item[data-movie-id="1292052"]');
      return {
        toolbarTitle: document.querySelector('#dw-wish-grid-toolbar strong')?.textContent,
        status: item.dataset.dwStatus,
        badge: item.querySelector('.dw-status-badge')?.textContent,
        pressed: [...item.querySelectorAll('.dw-status-action[aria-pressed="true"]')].map((button) => button.dataset.status),
        resources: [...item.querySelectorAll('.dw-resource-link')].map((link) => ({
          site: link.dataset.site,
          label: link.textContent,
          href: link.href,
          target: link.target,
          rel: link.rel
        }))
      };
    });

    assert.equal(card.toolbarTitle, '豆瓣影视收藏 · 自适应网格', `${url} 应显示通用工具栏`);
    assert.equal(card.status, status, `${url} 应识别页面状态`);
    assert.equal(card.badge, statusLabels[status], `${url} 应显示正确状态徽标`);
    assert.deepEqual(card.pressed, [status], `${url} 应只高亮当前状态`);
    assert.deepEqual(card.resources, expectedResources.map((resource) => ({
      ...resource,
      target: '_blank',
      rel: 'noopener noreferrer'
    })), `${url} 应保留两个资源搜索入口`);

    const titleCases = [
      ['4006470', '妖精的尾巴 / フェアリーテイル / Fairy Tail', '妖精的尾巴'],
      ['4006471', '影后／Born for the Spotlight / 其他译名', '影后'],
      ['4006472', '进击的巨人 第三季 Part.2 / 進撃の巨人 Season 3 Part.2', '进击的巨人 第三季 Part.2']
    ];
    for (const [movieId, caption, keyword] of titleCases) {
      const card = await page.evaluate((id) => {
        const item = document.querySelector(`.item[data-movie-id="${id}"]`);
        return {
          title: item?.querySelector('.dw-caption a')?.textContent,
          resources: [...(item?.querySelectorAll('.dw-resource-link') || [])].map((link) => ({
            site: link.dataset.site,
            label: link.textContent,
            href: link.href,
            target: link.target,
            rel: link.rel
          }))
        };
      }, movieId);
      assert.equal(card.title, caption, `${url} 卡片标题应保留完整片名`);
      assert.deepEqual(card.resources, expectedLinksFor(keyword), `${url} 多语言标题应只搜索中文主片名`);
    }

    const untitledCard = await page.evaluate(() => {
      const item = [...document.querySelectorAll('.item')].find((node) =>
        node.querySelector('a[href*="/subject/9999999/"]')
      );
      return item ? {
        caption: item.querySelectorAll('.dw-caption').length,
        resources: item.querySelectorAll('.dw-resource-link').length,
        actions: item.querySelectorAll('.dw-status-actions').length
      } : null;
    });
    assert.deepEqual(untitledCard, { caption: 0, resources: 0, actions: 0 }, `${url} 无标题条目不应生成网格组件`);
    matrixResults.push({ url, status });
  }

  await page.goto('https://movie.douban.com/subject/37191789/');
  await loadUserScript();
  await page.waitForSelector('#dw-subject-resources .dw-resource-link');
  const subjectResources = await page.evaluate(() => ({
    panelLabel: document.querySelector('#dw-subject-resources .dw-subject-resources-label')?.textContent,
    followingHeading: document.getElementById('dw-subject-resources')?.previousElementSibling?.tagName,
    resources: [...document.querySelectorAll('#dw-subject-resources .dw-resource-link')].map((link) => ({
      site: link.dataset.site,
      label: link.textContent,
      href: link.href,
      target: link.target,
      rel: link.rel
    })),
    gridMode: document.body.classList.contains('dw-wish-grid-mode'),
    toolbar: document.getElementById('dw-wish-grid-toolbar'),
    statusActions: document.querySelectorAll('.dw-status-action').length
  }));
  assert.equal(subjectResources.panelLabel, '资源搜索：');
  assert.equal(subjectResources.followingHeading, 'H1', '详情页资源入口应紧跟在标题后');
  assert.deepEqual(subjectResources.resources, expectedResources.map((resource) => ({
    ...resource,
    target: '_blank',
    rel: 'noopener noreferrer'
  })), '详情页应使用主片名提供两个资源搜索入口');
  assert.equal(subjectResources.gridMode, false, '详情页不应启用收藏网格模式');
  assert.equal(subjectResources.toolbar, null, '详情页不应显示收藏列表工具栏');
  assert.equal(subjectResources.statusActions, 0, '详情页不应显示三态按钮');

  const subjectTitleCases = [
    ['34812928', '鱿鱼游戏 第一季'],
    ['1292226', '2001太空漫游'],
    ['35593344', '奥本海默'],
    ['30445924', '1/2的魔法'],
    ['99999999', '2001太空漫游'],
    ['99999998', 'The Shawshank Redemption'],
    ['30293292', '进击的巨人 第三季 Part.2'],
    ['19897541', '机动战士高达 THE ORIGIN Ⅰ 青瞳的卡斯巴尔'],
    ['99999997', '高达 G之复国运动']
  ];
  for (const [movieId, keyword] of subjectTitleCases) {
    await page.goto(`https://movie.douban.com/subject/${movieId}/`);
    await loadUserScript();
    await page.waitForSelector('#dw-subject-resources .dw-resource-link');
    const resources = await page.evaluate(() =>
      [...document.querySelectorAll('#dw-subject-resources .dw-resource-link')].map((link) => ({
        site: link.dataset.site,
        label: link.textContent,
        href: link.href,
        target: link.target,
        rel: link.rel
      }))
    );
    assert.deepEqual(resources, expectedLinksFor(keyword), `详情页 ${movieId} 应只搜索中文主片名`);
  }

  await page.goto('https://movie.douban.com/mine?status=wish');
  await loadUserScript();
  await page.waitForSelector('.item .dw-status-actions');

  const initial = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="1292052"]');
    return {
      movieId: item.dataset.movieId,
      status: item.dataset.dwStatus,
      labels: [...item.querySelectorAll('.dw-status-action')].map((button) => button.textContent),
      pressed: [...item.querySelectorAll('.dw-status-action[aria-pressed="true"]')].map((button) => button.dataset.status),
      badge: item.querySelector('.dw-status-badge')?.textContent
    };
  });
  assert.deepEqual(initial, {
    movieId: '1292052',
    status: 'wish',
    labels: ['想看', '在看', '看过'],
    pressed: ['wish'],
    badge: '想看'
  });

  const initialResources = await page.evaluate(() =>
    [...document.querySelectorAll('.item:first-child .dw-resource-link')].map((link) => ({
      site: link.dataset.site,
      label: link.textContent,
      href: link.href,
      target: link.target,
      rel: link.rel
    }))
  );
  assert.deepEqual(initialResources, expectedResources.map((resource) => ({
    ...resource,
    target: '_blank',
    rel: 'noopener noreferrer'
  })), '每张卡片应有两个资源入口，并使用主片名搜索');

  await page.evaluate(() => {
    document
      .querySelector('.item:first-child .dw-resource-link[data-site="yuneu"]')
      .addEventListener('click', (event) => event.preventDefault(), { once: true });
  });
  const apiGetsBeforeResourceClick = apiGets.length;
  await page.click('.item:first-child .dw-resource-link[data-site="yuneu"]');
  await page.waitForTimeout(120);
  assert.equal(apiGets.length, apiGetsBeforeResourceClick, '点击资源搜索不应触发现有状态提交');

  await page.click('.item[data-movie-id="1292052"] .dw-status-action[data-status="wish"]');
  await page.waitForTimeout(150);
  assert.equal(apiGets.length, 0, '点击当前状态不应发起请求');

  await page.click('.item[data-movie-id="1292052"] .dw-status-action[data-status="collect"]');
  await page.waitForFunction(() =>
    [...document.querySelector('.item[data-movie-id="1292052"]').querySelectorAll('.dw-status-action')].every((button) => button.disabled)
  );
  const otherCardBusy = await page.evaluate(() =>
    [...document.querySelectorAll('.item[data-movie-id="4006470"] .dw-status-action')].some((button) => button.disabled)
  );
  assert.equal(otherCardBusy, false, '状态提交不应波及其他卡片的按钮');
  assert.equal(apiGets.length, 1, '应发起一次状态表单 GET');
  assert.match(apiGets[0].url, /\/j\/subject\/1292052\/interest\?interest=collect$/);

  await page.waitForFunction(() => document.querySelector('.item[data-movie-id="1292052"]')?.dataset.dwStatus === 'collect');
  const success = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="1292052"]');
    return {
      badge: item.querySelector('.dw-status-badge')?.textContent,
      pressed: [...item.querySelectorAll('.dw-status-action[aria-pressed="true"]')].map((button) => button.dataset.status),
      message: item.querySelector('.dw-status-message')?.textContent,
      disabled: [...item.querySelectorAll('.dw-status-action')].some((button) => button.disabled)
    };
  });
  assert.deepEqual(success, {
    badge: '看过',
    pressed: ['collect'],
    message: '状态已更新并确认。',
    disabled: false
  });

  assert.equal(posts.length, 1);
  assert.equal(posts[0].movieId, '1292052');
  assert.match(posts[0].url, /\/j\/subject\/1292052\/interest$/);
  assert.deepEqual(posts[0].fields, {
    ck: 'abc',
    interest: 'collect',
    rating: '8',
    comment: '保留评论',
    tags: 'test'
  });
  assert.match(posts[0].contentType, /application\/x-www-form-urlencoded/i);
  assert.match(posts[0].body, /(?:^|&)interest=collect(?:&|$)/);
  assert.doesNotMatch(posts[0].body, /share-shuo/);

  await page.click('.item[data-movie-id="1292052"] .dw-status-action[data-status="do"]');
  await page.waitForFunction(() =>
    document.querySelector('.item[data-movie-id="1292052"] .dw-status-message')?.dataset.state === 'error'
  );
  const failed = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="1292052"]');
    const message = item.querySelector('.dw-status-message');
    return {
      status: item.dataset.dwStatus,
      badge: item.querySelector('.dw-status-badge')?.textContent,
      pressed: [...item.querySelectorAll('.dw-status-action[aria-pressed="true"]')].map((button) => button.dataset.status),
      message: message?.textContent,
      injectedImages: message?.querySelectorAll('img').length,
      disabled: [...item.querySelectorAll('.dw-status-action')].some((button) => button.disabled)
    };
  });
  assert.equal(failed.status, 'collect', '失败后应保留原状态');
  assert.equal(failed.badge, '看过');
  assert.deepEqual(failed.pressed, ['collect']);
  assert.match(failed.message, /更新失败：模拟失败 <img src=x onerror=alert\(1\)>/);
  assert.equal(failed.injectedImages, 0, '错误文本必须按纯文本展示');
  assert.equal(failed.disabled, false);

  await page.click('.item[data-movie-id="1292052"] .dw-status-action[data-status="wish"]');
  await page.waitForFunction(() => document.querySelector('.item[data-movie-id="1292052"]')?.dataset.dwStatus === 'wish');
  assert.deepEqual(posts[2].fields, {
    ck: 'abc',
    interest: 'wish',
    rating: '',
    comment: '保留评论',
    tags: 'test'
  });
  assert.match(posts[2].contentType, /application\/x-www-form-urlencoded/i);

  await page.evaluate(() => {
    const item = document.createElement('div');
    item.className = 'item';
    item.dataset.movieId = '1292053';
    item.innerHTML = `
      <div class="pic"><a href="https://movie.douban.com/subject/1292053/"><span class="dw-status-badge">想看</span></a></div>
      <div class="dw-caption"><a href="https://movie.douban.com/subject/1292053/">赘婿·龙蛇篇 / 赘婿 第二季 / 赘婿 动画版第二季</a></div>
      <div class="dw-status-actions">
        <button type="button" class="dw-status-action" data-status="wish" aria-pressed="false">想看</button>
        <button type="button" class="dw-status-action" data-status="do" aria-pressed="false">在看</button>
        <button type="button" class="dw-status-action" data-status="collect" aria-pressed="false">看过</button>
        <div class="dw-status-message" role="status" aria-live="polite"></div>
      </div>`;
    document.querySelector('.grid-view').appendChild(item);
  });
  await page.waitForSelector('.item[data-movie-id="1292053"] .dw-resource-link');
  const dynamicResources = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="1292053"]');
    return {
      captions: item.querySelectorAll('.dw-caption').length,
      title: item.querySelector('.dw-caption a')?.textContent,
      resources: [...item.querySelectorAll('.dw-resource-link')].map((link) => ({
        site: link.dataset.site,
        label: link.textContent,
        href: link.href,
        target: link.target,
        rel: link.rel
      }))
    };
  });
  assert.equal(dynamicResources.captions, 1, '动态卡片不应产生重复标题');
  assert.equal(dynamicResources.title, '赘婿·龙蛇篇 / 赘婿 第二季 / 赘婿 动画版第二季');
  assert.deepEqual(dynamicResources.resources, expectedResources.map((resource) => ({
    ...resource,
    target: '_blank',
    rel: 'noopener noreferrer'
  })), '动态新增卡片也应自动补上两个资源入口');
  await page.click('.item[data-movie-id="1292053"] .dw-status-action[data-status="do"]');
  await page.waitForFunction(() =>
    document.querySelector('.item[data-movie-id="1292053"]')?.dataset.dwStatus === 'do'
  );
  const dynamic = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="1292053"]');
    return {
      badge: item.querySelector('.dw-status-badge')?.textContent,
      pressed: item.querySelector('.dw-status-action[data-status="do"]')?.getAttribute('aria-pressed')
    };
  });
  assert.deepEqual(dynamic, { badge: '在看', pressed: 'true' });
  assert.equal(apiGets.at(-1).movieId, '1292053');
  assert.equal(refreshCkGets, 1, 'HTTP 403 后应刷新一次 ck');
  assert.equal(posts.length, 5, '403 后应只重试一次');
  assert.equal(posts[3].movieId, '1292053');
  assert.deepEqual(posts[3].fields, {
    ck: 'abc',
    interest: 'do',
    rating: '8',
    comment: '保留评论',
    tags: 'test'
  });
  assert.deepEqual(posts[4].fields, {
    ck: 'refreshed-1292053',
    interest: 'do',
    rating: '8',
    comment: '保留评论',
    tags: 'test'
  });
  for (const post of posts) {
    assert.match(post.contentType, /application\/x-www-form-urlencoded/i);
    assert.doesNotMatch(post.body, /share-shuo/);
  }

  // C01: 复核短暂旧状态 → 延迟 800ms 重试一次后确认成功
  await page.evaluate(() => {
    for (const id of ['1292060', '1292061']) {
      const item = document.createElement('div');
      item.className = 'item';
      item.innerHTML = `<div class="pic"><a href="https://movie.douban.com/subject/${id}/"><img alt="复核卡片${id}"></a></div><div class="info"><div class="title"><a href="https://movie.douban.com/subject/${id}/">复核卡片${id}</a></div></div>`;
      document.querySelector('.grid-view').appendChild(item);
    }
  });
  await page.waitForSelector('.item[data-movie-id="1292061"] .dw-status-action');
  staleVerifies.set('1292060', { remaining: 1, status: 'wish' });
  const apiBeforeVerifyRetry = apiGets.length;
  const verifyRetryStartedAt = Date.now();
  await page.click('.item[data-movie-id="1292060"] .dw-status-action[data-status="do"]');
  await page.waitForFunction(() => {
    const item = document.querySelector('.item[data-movie-id="1292060"]');
    return item?.dataset.dwStatus === 'do'
      && item.querySelector('.dw-status-message')?.textContent === '状态已更新并确认。';
  }, null, { timeout: 5000 });
  const verifyRetryElapsed = Date.now() - verifyRetryStartedAt;
  assert.ok(verifyRetryElapsed >= 700, `复核不一致后应延迟重试（实际 ${verifyRetryElapsed}ms）`);
  const retryRecovered = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="1292060"]');
    const message = item.querySelector('.dw-status-message');
    return {
      status: item.dataset.dwStatus,
      badge: item.querySelector('.dw-status-badge')?.textContent,
      message: message?.textContent,
      messageState: message?.dataset.state,
      disabled: [...item.querySelectorAll('.dw-status-action')].some((button) => button.disabled)
    };
  });
  assert.deepEqual(retryRecovered, {
    status: 'do',
    badge: '在看',
    message: '状态已更新并确认。',
    messageState: 'success',
    disabled: false
  }, '复核重试一致后应正常提示并更新卡片');
  const verifyRetryGets = apiGets
    .slice(apiBeforeVerifyRetry)
    .filter((get) => get.movieId === '1292060' && get.url.includes('_='));
  assert.equal(verifyRetryGets.length, 2, '复核不一致时应只重试复核一次');

  // C01: 重试后仍不一致 → 黄色「已提交，待刷新确认」并更新卡片为目标状态
  staleVerifies.set('1292061', { remaining: 5, status: 'wish' });
  const apiBeforeMismatch = apiGets.length;
  await page.click('.item[data-movie-id="1292061"] .dw-status-action[data-status="do"]');
  await page.waitForFunction(() =>
    document.querySelector('.item[data-movie-id="1292061"] .dw-status-message')?.dataset.state === 'warning',
  null, { timeout: 5000 });
  const mismatchState = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="1292061"]');
    const message = item.querySelector('.dw-status-message');
    const baseMessage = document.querySelector('.item[data-movie-id="4006470"] .dw-status-message');
    return {
      status: item.dataset.dwStatus,
      badge: item.querySelector('.dw-status-badge')?.textContent,
      pressed: [...item.querySelectorAll('.dw-status-action[aria-pressed="true"]')].map((button) => button.dataset.status),
      message: message?.textContent,
      messageState: message?.dataset.state,
      messageColor: window.getComputedStyle(message).color,
      baseMessageColor: window.getComputedStyle(baseMessage).color,
      disabled: [...item.querySelectorAll('.dw-status-action')].some((button) => button.disabled)
    };
  });
  assert.deepEqual(mismatchState, {
    status: 'do',
    badge: '在看',
    pressed: ['do'],
    message: '已提交，待刷新确认，请刷新页面核对最新状态。',
    messageState: 'warning',
    messageColor: 'rgb(138, 90, 0)',
    baseMessageColor: 'rgb(102, 102, 102)',
    disabled: false
  }, '复核仍不一致时应按黄色待确认处理并更新卡片');
  const mismatchVerifyGets = apiGets
    .slice(apiBeforeMismatch)
    .filter((get) => get.movieId === '1292061' && get.url.includes('_='));
  assert.equal(mismatchVerifyGets.length, 2, '复核仍不一致时也只重试一次');

  // 自定义搜索渠道（localStorage）
  const encodedPrimary = encodeURIComponent(primaryTitle);
  await page.goto('https://movie.douban.com/mine?status=wish');
  await page.evaluate(() => {
    localStorage.setItem('dw-search-sites', JSON.stringify([
      { id: 'custom-1', label: '小雅', url: 'http://192.168.1.10:5678/search?box={q}' }
    ]));
  });
  await loadUserScript();
  await page.waitForSelector('.item .dw-status-actions');

  const customOnly = await page.evaluate(() =>
    [...document.querySelectorAll('.item:first-child .dw-resource-link')].map((link) => ({
      label: link.textContent,
      href: link.href
    }))
  );
  assert.deepEqual(customOnly, [{
    label: '小雅',
    href: `http://192.168.1.10:5678/search?box=${encodedPrimary}`
  }], '应只渲染 localStorage 中保存的渠道');

  await page.click('#dw-wish-grid-toolbar .dw-sites-toggle');
  await page.waitForSelector('#dw-sites-dialog .dw-sites-row');
  const dialogRows = await page.evaluate(() =>
    [...document.querySelectorAll('#dw-sites-dialog .dw-sites-row .dw-sites-name')].map((node) => node.textContent)
  );
  assert.deepEqual(dialogRows, ['小雅'], '面板应列出当前渠道');

  await page.click('#dw-sites-dialog .dw-sites-remove');
  await page.waitForFunction(() =>
    document.querySelectorAll('.item:first-child .dw-resource-link').length === 0
  );
  assert.equal(
    await page.evaluate(() => localStorage.getItem('dw-search-sites')),
    '[]',
    '移除最后一个渠道后应写入空列表'
  );

  await page.click('#dw-sites-dialog .dw-sites-reset');
  await page.waitForFunction(() =>
    document.querySelectorAll('.item:first-child .dw-resource-link').length === 2
  );
  assert.equal(
    await page.evaluate(() => localStorage.getItem('dw-search-sites')),
    null,
    '恢复默认应清空本地配置'
  );

  await page.evaluate(() => {
    const dialog = document.getElementById('dw-sites-dialog');
    dialog.querySelector('input[name="label"]').value = '测试站';
    dialog.querySelector('input[name="url"]').value = 'https://example.com/s/{q}';
    dialog.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() =>
    document.querySelectorAll('.item:first-child .dw-resource-link').length === 3
  );
  const withCustom = await page.evaluate(() =>
    [...document.querySelectorAll('.item:first-child .dw-resource-link')].map((link) => ({
      label: link.textContent,
      href: link.href
    }))
  );
  assert.deepEqual(withCustom[2], {
    label: '测试站',
    href: `https://example.com/s/${encodedPrimary}`
  }, '新增渠道应即时渲染在最后');

  // 编辑已有渠道
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#dw-sites-dialog .dw-sites-row')];
    rows[rows.length - 1].querySelector('.dw-sites-edit').click();
  });
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('#dw-sites-dialog button')]
      .find((b) => b.textContent.trim() === '保存修改');
    return !!button && !button.hidden;
  });
  const editPrefill = await page.evaluate(() => ({
    label: document.querySelector('#dw-sites-dialog input[name="label"]').value,
    url: document.querySelector('#dw-sites-dialog input[name="url"]').value,
    cancelVisible: ![...document.querySelectorAll('#dw-sites-dialog button')]
      .find((b) => b.textContent.trim() === '取消')?.hidden
  }));
  assert.deepEqual(editPrefill, {
    label: '测试站',
    url: 'https://example.com/s/{q}',
    cancelVisible: true
  }, '编辑应回填名称和地址并显示取消');

  await page.evaluate(() => {
    const dialog = document.getElementById('dw-sites-dialog');
    dialog.querySelector('input[name="label"]').value = '改名站';
    dialog.querySelector('input[name="url"]').value = 'https://example.org/q?w={q}';
    dialog.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.item:first-child .dw-resource-link')].some((a) => a.textContent === '改名站')
  );
  const edited = await page.evaluate(() =>
    [...document.querySelectorAll('.item:first-child .dw-resource-link')].map((link) => ({
      label: link.textContent,
      href: link.href
    }))
  );
  assert.equal(edited.length, 3, '编辑不应新增渠道');
  assert.deepEqual(edited[2], {
    label: '改名站',
    href: `https://example.org/q?w=${encodedPrimary}`
  }, '编辑应更新名称和地址');

  await page.evaluate(() => localStorage.removeItem('dw-search-sites'));

  // 纯函数与测试钩子
  await page.goto('https://movie.douban.com/mine?status=wish');
  await loadUserScript();
  await page.waitForSelector('.item .dw-status-actions');
  const pureResults = await page.evaluate(() => {
    const t = window.__dwWishGridTest;
    return {
      primaryTitle: [
        t.primaryTitle('赘婿·龙蛇篇 / 赘婿 第二季 / 赘婿 动画版第二季'),
        t.primaryTitle('影后／Born for the Spotlight / 其他译名'),
        t.primaryTitle('   ')
      ],
      validSite: [
        t.isValidSearchSite({ id: 'a', label: 'A', url: 'https://example.com/q?w={q}' }),
        t.isValidSearchSite(null),
        t.isValidSearchSite({ id: 'a', label: 'A', url: 'ftp://example.com/{q}' }),
        t.isValidSearchSite({ id: 'a', label: 'A', url: 'https://example.com/' }),
        t.isValidSearchSite({ id: '', label: 'A', url: 'https://example.com/{q}' }),
        t.isValidSearchSite({ id: 'a', label: '   ', url: 'https://example.com/{q}' })
      ],
      formErrors: [
        t.validateSearchSiteForm('', 'https://a/{q}', null),
        t.validateSearchSiteForm('A', 'ftp://a/{q}', null),
        t.validateSearchSiteForm('A', 'https://a/', null),
        t.validateSearchSiteForm('云易搜', 'https://a/{q}', null),
        t.validateSearchSiteForm('新站', 'https://a/{q}', null)
      ],
      interest: [
        t.readInterestStatus({ interest_status: 'do' }),
        t.readInterestStatus({ html: '<input name="interest" value="collect" checked>' }),
        t.readInterestStatus(null)
      ],
      trim: [
        t.trimOriginalTitle('鱿鱼游戏 第一季 오징어 게임'),
        t.trimOriginalTitle('2001太空漫游 2001: A Space Odyssey'),
        t.trimOriginalTitle('The Shawshank Redemption')
      ],
      foreign: [
        t.isForeignTitleWord('Part.2'),
        t.isForeignTitleWord('G之复国运动'),
        t.isForeignTitleWord('오징어')
      ],
      href: t.siteHref({ url: 'https://e.com/s/{q}?x={q}' }, 'a b'),
      host: t.siteHost('https://example.com/s/{q}'),
      badHost: t.siteHost('not a url'),
      retryAfter: [
        t.retryAfterDelay(new Response('', { status: 429, headers: { 'Retry-After': '2' } }), 700),
        t.retryAfterDelay(new Response('', { status: 429, headers: { 'Retry-After': '999' } }), 700),
        t.retryAfterDelay(new Response('', { status: 429, headers: { 'Retry-After': 'soon' } }), 700),
        t.retryAfterDelay(new Response('', { status: 429 }), 700)
      ]
    };
  });
  assert.deepEqual(pureResults, {
    primaryTitle: ['赘婿·龙蛇篇', '影后', ''],
    validSite: [true, false, false, false, false, false],
    formErrors: [
      '请填写名称。',
      '地址必须以 http:// 或 https:// 开头。',
      '地址里要用 {q} 占位关键词。',
      '已经有一个同名渠道了。',
      ''
    ],
    interest: ['do', 'collect', null],
    trim: ['鱿鱼游戏 第一季', '2001太空漫游', 'The Shawshank Redemption'],
    foreign: [true, false, true],
    href: 'https://e.com/s/a%20b?x=a%20b',
    host: 'example.com',
    badHost: 'not a url',
    retryAfter: [2000, 10000, 700, 700]
  }, '纯函数行为应符合预期');

  // R05: 畸形 cookie 转义不抛异常
  await page.evaluate(() => {
    document.cookie = 'ck=%E0%A4%A; path=/';
  });
  const malformedCookie = await page.evaluate(() => window.__dwWishGridTest.readCookie('ck'));
  assert.equal(malformedCookie, '%E0%A4%A', '畸形转义的 cookie 应回退到原始字符串');
  await page.evaluate(() => {
    document.cookie = 'ck=; Max-Age=0; path=/';
  });

  // localStorage 损坏 / 全部无效 / 空列表
  await page.goto('https://movie.douban.com/mine?status=wish');
  await page.evaluate(() => localStorage.setItem('dw-search-sites', '{not json'));
  await loadUserScript();
  await page.waitForSelector('.item .dw-resource-link');
  const corruptedSites = await page.evaluate(() =>
    [...document.querySelectorAll('.item:first-child .dw-resource-link')].map((link) => link.dataset.site)
  );
  assert.deepEqual(corruptedSites, ['yuneu', 'goupan'], '损坏 JSON 应回退到默认渠道');

  await page.goto('https://movie.douban.com/mine?status=wish');
  await page.evaluate(() => {
    localStorage.setItem('dw-search-sites', JSON.stringify([
      { id: 'bad', label: 'Bad', url: 'file:///x/{q}' }
    ]));
  });
  await loadUserScript();
  await page.waitForSelector('.item .dw-resource-link');
  const invalidSites = await page.evaluate(() =>
    [...document.querySelectorAll('.item:first-child .dw-resource-link')].map((link) => link.dataset.site)
  );
  assert.deepEqual(invalidSites, ['yuneu', 'goupan'], '全部无效的配置应回退到默认渠道');

  await page.goto('https://movie.douban.com/mine?status=wish');
  await page.evaluate(() => localStorage.setItem('dw-search-sites', '[]'));
  await loadUserScript();
  await page.waitForSelector('.item .dw-status-actions');
  const emptySites = await page.evaluate(() => ({
    links: document.querySelectorAll('.item:first-child .dw-resource-link').length
  }));
  assert.equal(emptySites.links, 0, '空列表是有效配置，不应渲染搜索链接');
  await page.click('#dw-wish-grid-toolbar .dw-sites-toggle');
  await page.waitForSelector('#dw-sites-dialog .dw-sites-empty');
  assert.equal(
    await page.evaluate(() => document.querySelector('#dw-sites-dialog .dw-sites-empty')?.textContent),
    '还没有渠道，在下面添加一个。'
  );
  await page.click('#dw-sites-dialog .dw-sites-close');
  await page.evaluate(() => localStorage.removeItem('dw-search-sites'));

  // C04: 无标题条目晚到标题后补全组件
  await page.goto('https://movie.douban.com/mine?status=wish');
  await loadUserScript();
  await page.waitForSelector('.item .dw-status-actions');
  await page.evaluate(() => {
    const item = document.createElement('div');
    item.className = 'item';
    item.dataset.testLate = 'true';
    item.innerHTML = '<div class="pic"><a href="https://movie.douban.com/subject/7777777/"><img alt=""></a></div><div class="info"><div class="title"><a href="https://movie.douban.com/subject/7777777/"></a></div></div>';
    document.querySelector('.grid-view').appendChild(item);
  });
  await page.waitForTimeout(80);
  const beforeLateTitle = await page.evaluate(() => {
    const item = document.querySelector('.item[data-test-late]');
    return {
      classified: item.classList.contains('dw-wish-item'),
      actions: item.querySelectorAll('.dw-status-actions').length
    };
  });
  assert.deepEqual(beforeLateTitle, { classified: false, actions: 0 }, '无标题条目不应提前标记为已处理');
  await page.evaluate(() => {
    document.querySelector('.item[data-test-late] .info .title a').textContent = '晚到的标题 / 原名';
  });
  await page.waitForSelector('.item[data-movie-id="7777777"] .dw-resource-link');
  const lateTitle = await page.evaluate(() => {
    const item = document.querySelector('.item[data-test-late]');
    return {
      classified: item.classList.contains('dw-wish-item'),
      title: item.querySelector('.dw-caption a')?.textContent,
      resources: [...item.querySelectorAll('.dw-resource-link')].map((link) => link.dataset.site),
      pressed: item.querySelector('.dw-status-action[aria-pressed="true"]')?.dataset.status,
      infoRemoved: !!item.querySelector('.info')
    };
  });
  assert.deepEqual(lateTitle, {
    classified: true,
    title: '晚到的标题 / 原名',
    resources: ['yuneu', 'goupan'],
    pressed: 'wish',
    infoRemoved: false
  }, '标题晚到时卡片应补全标题、状态和资源搜索入口');

  // 选择器降级：只有海报 alt 的条目、没有 subject 链接的条目
  await page.evaluate(() => {
    const altOnly = document.createElement('div');
    altOnly.className = 'item';
    altOnly.dataset.testAlt = 'true';
    altOnly.innerHTML = '<div class="pic"><a href="https://movie.douban.com/subject/8888888/"><img alt="仅有海报标题"></a></div>';
    const noId = document.createElement('div');
    noId.className = 'item';
    noId.dataset.testNoId = 'true';
    noId.innerHTML = '<div class="pic"><a href="#"><img alt="没有链接的影片"></a></div>';
    document.querySelector('.grid-view').append(altOnly, noId);
  });
  await page.waitForSelector('.item[data-test-alt] .dw-resource-link');
  await page.waitForSelector('.item[data-test-no-id] .dw-status-action');
  const degraded = await page.evaluate(() => {
    const altOnly = document.querySelector('.item[data-test-alt]');
    const noId = document.querySelector('.item[data-test-no-id]');
    return {
      altTitle: altOnly.querySelector('.dw-caption a')?.textContent,
      altId: altOnly.dataset.movieId,
      altResources: altOnly.querySelectorAll('.dw-resource-link').length,
      noIdMovie: noId.dataset.movieId || null,
      noIdTitle: noId.querySelector('.dw-caption a')?.textContent,
      noIdActions: noId.querySelectorAll('.dw-status-action').length
    };
  });
  assert.deepEqual(degraded, {
    altTitle: '仅有海报标题',
    altId: '8888888',
    altResources: 2,
    noIdMovie: null,
    noIdTitle: '没有链接的影片',
    noIdActions: 3
  }, '缺少标题链接或 subject 链接时应降级生成卡片');
  const apiBeforeNoId = apiGets.length;
  await page.click('.item[data-test-no-id] .dw-status-action[data-status="do"]');
  await page.waitForFunction(() =>
    document.querySelector('.item[data-test-no-id] .dw-status-message')?.textContent.includes('无法识别影片 ID')
  );
  assert.equal(apiGets.length, apiBeforeNoId, '无法识别影片 ID 时不应发起状态请求');

  // R03 / P02: 详情页标题晚到、标题被替换
  await page.goto('https://movie.douban.com/subject/88888888/');
  await loadUserScript();
  await page.waitForTimeout(80);
  assert.equal(
    await page.evaluate(() => document.getElementById('dw-subject-resources')),
    null,
    '标题出现前不应渲染详情页入口'
  );
  await page.evaluate(() => {
    const h1 = document.createElement('h1');
    h1.innerHTML = '<span property="v:itemreviewed">迟到详情 / 别名</span> <span class="year">(2026)</span>';
    document.getElementById('content').prepend(h1);
  });
  await page.waitForSelector('#dw-subject-resources .dw-resource-link');
  const lateSubject = await page.evaluate(() => ({
    keyword: document.getElementById('dw-subject-resources').dataset.keyword,
    links: [...document.querySelectorAll('#dw-subject-resources .dw-resource-link')].map((link) => link.dataset.site),
    position: document.getElementById('dw-subject-resources').previousElementSibling?.tagName
  }));
  assert.deepEqual(lateSubject, {
    keyword: '迟到详情',
    links: ['yuneu', 'goupan'],
    position: 'H1'
  }, '标题晚到时详情页入口应自动出现并紧跟标题');

  await page.evaluate(() => {
    const old = document.querySelector('#content h1');
    const h1 = document.createElement('h1');
    h1.innerHTML = '<span property="v:itemreviewed">替换后的标题</span>';
    old.replaceWith(h1);
    document.title = '替换后的标题 (豆瓣)';
  });
  await page.waitForFunction(() =>
    document.getElementById('dw-subject-resources')?.dataset.keyword === '替换后的标题'
  );
  const replacedSubject = await page.evaluate(() => ({
    follows: document.getElementById('dw-subject-resources').previousElementSibling === document.querySelector('#content h1'),
    href: document.querySelector('#dw-subject-resources .dw-resource-link').href
  }));
  assert.equal(replacedSubject.follows, true, '标题被替换后入口应重新紧跟新标题');
  assert.equal(
    replacedSubject.href,
    `https://so.yuneu.com/s/${encodeURIComponent('替换后的标题')}.html`
  );

  // R01: 列表首屏请求超时后重试，不永久卡在 loading
  await page.goto('https://movie.douban.com/mine?status=wish');
  const startsBeforeTimeout = listRequestStarts.length;
  hangNextGridRequest = true;
  await loadUserScript({ requestTimeoutMs: 200 });
  await page.waitForSelector('.item .dw-status-actions');
  await page.waitForFunction(() => /已加载到 6 页上限/.test(
    document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent || ''
  ), null, { timeout: 5000 });
  const timeoutListState = await page.evaluate(() => ({
    status: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent,
    reloadDisabled: document.querySelectorAll('#dw-wish-grid-toolbar .dw-toolbar-actions button')[1]?.disabled
  }));
  assert.match(timeoutListState.status, /已加载到 6 页上限，共 5 部/);
  assert.equal(timeoutListState.reloadDisabled, false, '超时重试后按钮应恢复可用');
  assert.ok(
    listRequestStarts.slice(startsBeforeTimeout).filter((start) => start === '0').length >= 2,
    '首屏请求超时后应重试第 1 页'
  );

  // R01: 状态表单 GET 超时后给出错误并恢复按钮
  await page.goto('https://movie.douban.com/mine?status=wish');
  await loadUserScript({ requestTimeoutMs: 200 });
  await page.waitForSelector('.item .dw-status-actions');
  hangInterestGetMovieIds.add('4006470');
  const apiBeforeTimeout = apiGets.length;
  await page.click('.item[data-movie-id="4006470"] .dw-status-action[data-status="do"]');
  await page.waitForFunction(() =>
    document.querySelector('.item[data-movie-id="4006470"] .dw-status-message')?.dataset.state === 'error'
  );
  const timeoutUpdateState = await page.evaluate(() => {
    const item = document.querySelector('.item[data-movie-id="4006470"]');
    return {
      text: item.querySelector('.dw-status-message')?.textContent,
      disabled: [...item.querySelectorAll('.dw-status-action')].some((button) => button.disabled),
      status: item.dataset.dwStatus
    };
  });
  assert.match(timeoutUpdateState.text, /更新失败：请求超时/);
  assert.equal(timeoutUpdateState.disabled, false, '超时后状态按钮应恢复可用');
  assert.equal(timeoutUpdateState.status, 'wish', '超时后应保留原状态');
  assert.equal(apiGets.length, apiBeforeTimeout + 1);

  // R04 / 失败分支：429 读取 Retry-After 后重试成功
  await page.goto('https://movie.douban.com/mine?status=wish');
  const startsBeforeTransient = listRequestStarts.length;
  transientListFailures.set('5', 1);
  await loadUserScript({ maxPages: 3 });
  await page.waitForFunction(() =>
    document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state === 'warning',
  null, { timeout: 5000 });
  const transientRequests = listRequestStarts
    .slice(startsBeforeTransient)
    .filter((start) => start === '5');
  assert.equal(transientRequests.length, 2, '429 后应重试一次并成功');

  // C02: 单页持续 500 时继续加载其余页，汇总「部分完成」并只重试失败页
  await page.goto('https://movie.douban.com/mine?status=wish');
  const startsBeforeFailure = listRequestStarts.length;
  failListStarts.add('10');
  await loadUserScript({ maxPages: 5 });
  await page.waitForFunction(() =>
    document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state === 'warning',
  null, { timeout: 5000 });
  const partialState = await page.evaluate(() => ({
    status: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent,
    statusState: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state,
    reloadText: document.querySelectorAll('#dw-wish-grid-toolbar .dw-toolbar-actions button')[1]?.textContent,
    reloadDisabled: document.querySelectorAll('#dw-wish-grid-toolbar .dw-toolbar-actions button')[1]?.disabled,
    cards: document.querySelectorAll('.grid-view .item').length
  }));
  assert.deepEqual(partialState, {
    status: '部分完成：成功 4 页，失败 1 页（第 3 页），已显示 5 部。点「重试失败页」补齐。',
    statusState: 'warning',
    reloadText: '重试失败页',
    reloadDisabled: false,
    cards: 5
  }, '单页失败后应继续加载并显示部分完成');
  const failureRequests = listRequestStarts.slice(startsBeforeFailure);
  assert.equal(
    failureRequests.filter((start) => start === '10').length,
    2,
    '单页 500 应重试一次后记为失败页'
  );
  assert.ok(
    failureRequests.includes('15') && failureRequests.includes('20'),
    '失败页之后的页面应继续请求'
  );
  failListStarts.delete('10');

  const startsBeforeRetry = listRequestStarts.length;
  await page.click('#dw-wish-grid-toolbar .dw-toolbar-actions button:last-child');
  await page.waitForFunction(() =>
    /已加载到 5 页上限/.test(
      document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent || ''
    ),
  null, { timeout: 5000 });
  const retriedState = await page.evaluate(() => ({
    status: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent,
    statusState: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state,
    reloadText: document.querySelectorAll('#dw-wish-grid-toolbar .dw-toolbar-actions button')[1]?.textContent,
    reloadDisabled: document.querySelectorAll('#dw-wish-grid-toolbar .dw-toolbar-actions button')[1]?.disabled,
    cards: document.querySelectorAll('.grid-view .item').length
  }));
  assert.deepEqual(retriedState, {
    status: '已加载到 5 页上限，共 5 部，可能还有更多',
    statusState: 'warning',
    reloadText: '刷新全部',
    reloadDisabled: false,
    cards: 5
  }, '重试失败页补齐后应回到完成状态');
  assert.deepEqual(
    listRequestStarts.slice(startsBeforeRetry),
    ['10'],
    '点「重试失败页」应只请求失败的页面'
  );

  // C03: 真到 MAX_PAGES 上限 → 黄色预警；自然结束（空页）→ 不报上限
  await page.goto('https://movie.douban.com/mine?status=wish');
  await loadUserScript({ maxPages: 3 });
  await page.waitForFunction(() =>
    document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state === 'warning',
  null, { timeout: 5000 });
  const limitState = await page.evaluate(() => ({
    status: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent,
    statusState: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state,
    reloadText: document.querySelectorAll('#dw-wish-grid-toolbar .dw-toolbar-actions button')[1]?.textContent
  }));
  assert.deepEqual(limitState, {
    status: '已加载到 3 页上限，共 5 部，可能还有更多',
    statusState: 'warning',
    reloadText: '刷新全部'
  }, '真正到页数上限时应显示黄色预警');

  await page.goto('https://movie.douban.com/mine?status=wish');
  const startsBeforeEnd = listRequestStarts.length;
  emptyListStarts.add('5');
  await loadUserScript({ maxPages: 6, pageConcurrency: 2 });
  await page.waitForFunction(() => /全部加载完成/.test(
    document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent || ''
  ), null, { timeout: 5000 });
  const naturalState = await page.evaluate(() => ({
    status: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent,
    statusState: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state
  }));
  assert.deepEqual(naturalState, {
    status: '全部加载完成，共 5 部',
    statusState: ''
  }, '自然结束不应报页数上限');
  const endRequests = listRequestStarts.slice(startsBeforeEnd);
  assert.ok(endRequests.includes('5'), '应请求到空页');
  assert.ok(!endRequests.includes('15'), '遇到空页后不应继续请求后续批次');
  emptyListStarts.delete('5');

  await page.goto('https://movie.douban.com/mine?status=wish');
  const startsBeforeEmptyLimit = listRequestStarts.length;
  emptyListStarts.add('10');
  await loadUserScript({ maxPages: 3 });
  await page.waitForFunction(() =>
    document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent === '全部加载完成，共 5 部',
  null, { timeout: 5000 });
  const emptyLimitState = await page.evaluate(() => ({
    status: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.textContent,
    statusState: document.querySelector('#dw-wish-grid-toolbar .dw-toolbar-status')?.dataset.state,
    reloadText: document.querySelectorAll('#dw-wish-grid-toolbar .dw-toolbar-actions button')[1]?.textContent
  }));
  assert.deepEqual(emptyLimitState, {
    status: '全部加载完成，共 5 部',
    statusState: '',
    reloadText: '刷新全部'
  }, '第 MAX_PAGES 页恰好为空页自然结束时不应报上限');
  const emptyLimitRequests = listRequestStarts.slice(startsBeforeEmptyLimit);
  assert.ok(emptyLimitRequests.includes('10'), '应请求到最后一页的空页');
  emptyListStarts.delete('10');

  // R02: 找不到 .grid-view 超时后 → 页面顶部黄色提示条 + 44×44 关闭按钮
  missingGridNext = true;
  await page.goto('https://movie.douban.com/mine?status=wish');
  await loadUserScript({ listReadyTimeoutMs: 120, listReadyPollMs: 20 });
  await page.waitForSelector('#dw-grid-notice', { timeout: 3000 });
  const gridNotice = await page.evaluate(() => {
    const content = document.getElementById('content');
    const notice = document.getElementById('dw-grid-notice');
    const text = notice.querySelector('.dw-grid-notice-text');
    const close = notice.querySelector('.dw-grid-notice-close');
    const closeRect = close.getBoundingClientRect();
    return {
      firstChild: content.firstElementChild === notice,
      role: notice.getAttribute('role'),
      text: text?.textContent,
      closeText: close?.textContent,
      closeLabel: close?.getAttribute('aria-label'),
      closeWidth: Math.round(closeRect.width),
      closeHeight: Math.round(closeRect.height),
      noticeColor: window.getComputedStyle(notice).color,
      noticeBackground: window.getComputedStyle(notice).backgroundColor,
      gridMode: document.body.classList.contains('dw-wish-grid-mode'),
      toolbar: document.getElementById('dw-wish-grid-toolbar'),
      statusActions: document.querySelectorAll('.dw-status-action').length
    };
  });
  assert.deepEqual(gridNotice, {
    firstChild: true,
    role: 'status',
    text: '未找到收藏列表，网格未启用。可能尚未登录、页面仍在加载或豆瓣页面结构已变化；请确认已登录后刷新页面重试。',
    closeText: '关闭',
    closeLabel: '关闭提示',
    closeWidth: 44,
    closeHeight: 44,
    noticeColor: 'rgb(107, 74, 0)',
    noticeBackground: 'rgb(255, 250, 240)',
    gridMode: false,
    toolbar: null,
    statusActions: 0
  }, '找不到收藏列表超时后应显示提示条与 44×44 关闭按钮');
  await page.click('#dw-grid-notice .dw-grid-notice-close');
  assert.equal(await page.evaluate(() => document.getElementById('dw-grid-notice')), null, '点关闭应移除提示条');

  // R06: 多卡并发 403 共享一次 ck 刷新
  await page.goto('https://movie.douban.com/mine?status=wish');
  await loadUserScript();
  await page.waitForSelector('.item .dw-status-actions');
  await page.evaluate(() => {
    for (const id of ['1292055', '1292056']) {
      const item = document.createElement('div');
      item.className = 'item';
      item.innerHTML = `<div class="pic"><a href="https://movie.douban.com/subject/${id}/"><img alt="并发卡片${id}"></a></div><div class="info"><div class="title"><a href="https://movie.douban.com/subject/${id}/">并发卡片${id}</a></div></div>`;
      document.querySelector('.grid-view').appendChild(item);
    }
  });
  await page.waitForSelector('.item[data-movie-id="1292056"] .dw-status-actions');
  const refreshBeforeConcurrent = refreshCkGets;
  const postsBeforeConcurrent = posts.length;
  await page.evaluate(() => {
    document.querySelector('.item[data-movie-id="1292055"] .dw-status-action[data-status="do"]').click();
    document.querySelector('.item[data-movie-id="1292056"] .dw-status-action[data-status="do"]').click();
  });
  await page.waitForFunction(() => (
    document.querySelector('.item[data-movie-id="1292055"]')?.dataset.dwStatus === 'do' &&
    document.querySelector('.item[data-movie-id="1292056"]')?.dataset.dwStatus === 'do'
  ), null, { timeout: 5000 });
  const concurrentPosts = posts.slice(postsBeforeConcurrent);
  assert.equal(refreshCkGets, refreshBeforeConcurrent + 1, '并发 403 只应刷新一次 ck');
  assert.equal(concurrentPosts.length, 4, '两张卡片各提交一次并各重试一次');
  const retryCks = concurrentPosts
    .filter((post) => post.fields.ck !== 'abc')
    .map((post) => post.fields.ck);
  assert.equal(retryCks.length, 2);
  assert.equal(new Set(retryCks).size, 1, '并发卡片应复用同一次刷新的 ck');

  await browser.close();
  console.log(JSON.stringify({
    ok: true,
    apiGets: apiGets.length,
    posts: posts.length,
    refreshCkGets,
    dynamicCard: dynamic,
    subjectResources,
    pages: matrixResults
  }, null, 2));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
