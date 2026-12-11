/**
 * Every user-visible string the site chrome renders.
 *
 * /data is the CMS: a site owner should be able to change the wording of the
 * search dialog, the RSS modal, the article furniture or the footer without
 * touching a component. Content (posts, pages) stays in data/content; this file
 * is only UI copy. Technical strings (log messages, class names, URL paths,
 * analytics labels) stay in code.
 *
 * Functions exist where the sentence contains data; keep the same interpolation
 * and punctuation so a translation reads naturally. Template clones get this
 * file from template/data/copy.js and can rewrite it freely.
 */
export const copy = {
  common: {
    home: "首页",
    close: "关闭",
    copy: "复制",
    copied: "已复制 ✓",
    copyFailed: "复制失败，请手动复制",
    retry: "重试",
    tags: "标签",
    postsCount: (n) => `共 ${n} 篇文章`,
    postCount: (n) => `${n} 篇文章`,
  },
  archive: {
    title: "归档",
    latest: "最新",
    empty: "暂无文章",
    loadMore: "加载更多",
  },
  post: {
    archive: "归档",
    words: (n) => `${n} 字`,
    coverAlt: (title) => `封面 ${title}`,
    updatedAt: (date) => `最后更新于 ${date}`,
    viewOnGithub: "在 GitHub 上查看",
    prev: "上一篇",
    next: "下一篇",
    toc: "目录",
    backHome: "← 返回首页",
    related: "相关推荐",
    table: "表格",
    zoom: "放大图片",
    openSource: "开源项目",
    readingTime: (minutes) => `约 ${minutes} 分钟`,
  },
  tags: {
    title: (label) => `标签「${label}」下的所有文章`,
    crumb: (label) => `标签「${label}」`,
    aria: (label, count) => `${label}，${count} 篇文章`,
  },
  lightbox: {
    viewer: (index, total) => `图片查看器：第 ${index} 张，共 ${total} 张`,
    close: "关闭",
    prev: "上一张",
    next: "下一张",
    zoomOut: "缩小",
    zoomIn: "放大",
    original: "原始大小",
    downloadCurrent: "下载当前图片",
    downloadCurrentTitle: "下载当前图片（屏幕上这张）",
    downloadOriginal: "下载原图",
    downloadOriginalTitle: "下载原图（源文件）",
  },
  search: {
    ariaLabel: "搜索全站",
    placeholder: "搜索文章、页面与标签…",
    resultsLabel: "搜索结果",
    posts: "文章",
    pages: "页面",
    tags: "标签",
    emptyTitle: (query) => `没有找到「${query}」`,
    emptyHint: "试试更短的关键词，或换一种说法。",
    errorTitle: "搜索服务暂时没有响应",
    errorHint: "你的输入还在，重试一次即可。",
    retry: "重试",
    minQuery: (n) => `输入至少 ${n} 个字符，搜索标题、正文与标签。`,
    keySelect: "选择",
    keyOpen: "打开",
    keyClose: "关闭",
    sortToDate: "当前按相关度排序，切换为按日期排序",
    sortToRelevance: "当前按日期排序，切换为按相关度排序",
    sortRelevance: "相关度",
    sortDate: "日期",
    resultCount: (count, ms) => `共 ${count} 条结果 · ${ms}ms`,
    searching: "搜索中…",
    idle: "站点全文搜索",
    scoreTitle: (score) => `相关度 ${score}%`,
    score: (score) => `相关度 ${score}%`,
  },
  rss: {
    aria: "RSS 订阅",
    title: "订阅更新",
    intro: "文章订阅均为",
    fullText: "全文输出",
    introRest:
      "，微博RSS包括日常含图文的随想，更新频率较高。点击右侧链接即可复制订阅地址，粘贴到你的 RSS 阅读器。",
    copyFailedManual: "浏览器拒绝了自动复制，请手动复制上方地址。",
    feeds: {
      wechat: { label: "博文", desc: "微信公众号", copied: "已复制微信公众号名称" },
      rss: { label: "博文", desc: "RSS 2.0", copied: "已复制 RSS 2.0 全文输出地址" },
      atom: { label: "博文", desc: "Atom Feed", copied: "已复制 Atom 全文输出地址" },
      json: { label: "博文", desc: "JSON Feed", copied: "已复制 JSON Feed 全文输出地址" },
      microblog: { label: "微博图文", desc: "RSS 2.0", copied: "已复制微博图文 RSS 地址" },
    },
  },
  email: {
    title: "联系我",
    intro: "欢迎来信交流。点击下方按钮即可复制我的邮箱地址。",
    copied: "已复制邮箱地址",
    copyFailedManual: "浏览器拒绝了自动复制，请长按/选中上方邮箱手动复制。",
    or: "或者",
    openApp: "打开邮件应用",
  },
  agent: {
    title: "Agent 接入",
    ariaModes: "Agent 接入方式",
    copy: "复制",
    copied: "已复制 ✓",
    manual: "手动复制",
    clientConfig: "客户端配置",
    mcpEndpoint: "MCP 端点",
    a2aIntro: "A2A 客户端先读取 Agent Card，再向 JSON-RPC 端点发送消息。",
    a2aExample: "A2A 调用示例",
    discovery: "能力与接口发现文档",
    send: "发送 message/send",
  },
  footer: {
    zhihu: "知乎",
  },
  notFound: {
    title: "页面不存在",
    description: "这个地址没有对应的内容，可能已经改名、被移动或从未存在过。",
    home: "返回首页",
    archive: "查看归档",
  },
  microblog: {
    title: "微博",
    rssTitle: "微博 RSS",
    imageAlt: "微博配图",
    empty: "还没有微博，过几天再来看看。",
    year: (year) => `${year} 年`,
  },
};

export default copy;
