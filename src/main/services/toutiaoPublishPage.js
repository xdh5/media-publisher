"use strict";

const PAGES = {
  video: { url: "https://mp.toutiao.com/profile_v4/xigua/upload-video",
    selectors: [['.byte-upload input[type="file"]', '.video-form input[type="file"]', '.upload-container input[type="file"]']] },
  article: { url: "https://mp.toutiao.com/profile_v4/graphic/publish",
    selectors: [['textarea[placeholder*="文章标题"]'], ['.ProseMirror[contenteditable="true"]']] },
  micro: { url: "https://mp.toutiao.com/profile_v4/weitoutiao/publish",
    selectors: [['.ProseMirror[contenteditable="true"]']] },
};

/** 发布和预检共用真实页面及编辑器规则，避免文章检查误用视频上传页。 */
export function getToutiaoPublishPage(contentType = "video") {
  const config = PAGES[contentType];
  if (!config) throw new Error("头条内容类型必须为 video、article 或 micro");
  return config;
}
