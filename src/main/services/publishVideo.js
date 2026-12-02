"use strict";

import path from "path";
import { normalizeCreativeStatement } from "../../shared/creativeStatement.js";
import ptConfig from "../config/ptConfig";
import { runPuppeteerTask } from "./puppeteerFile";
import { getToutiaoPublishPage } from "./toutiaoPublishPage.js";
import {
  isRemotePublishFile,
  resolvePublishFile,
  guessFileNameFromUrl,
} from "./resolvePublishFile";
import { resolvePublishCompletion } from "../../shared/publishResult.js";
import {
  parseOfficialPublishAt,
  supportsOfficialSchedule,
} from "./upLoad/officialSchedule.js";

function fileStemFromSource(source) {
  const raw = String(source || "").trim();
  const base = isRemotePublishFile(raw)
    ? guessFileNameFromUrl(raw)
    : path.basename(path.resolve(raw));
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(0, i) : base;
}

function derivePhoneForRecord(v) {
  if (v.phone) return String(v.phone);
  if (!v.partition) return "";
  const stripped = String(v.partition).replace(/^persist:/, "");
  const idx = stripped.indexOf(v.platform);
  return idx > 0 ? stripped.slice(0, idx) : stripped;
}

/**
 * 单文件发布（与 cli publish 单文件模式一致）
 * @param {object} v parsePublishArgs 解析后的参数
 * @returns {Promise<{ exitCode: number, status?: string, scheduled?: boolean, id?: string|null, publishAt?: string, message?: string }>}
 */
export async function runSingleFilePublish(v) {
  const cfg = ptConfig[v.platform];
  if (!cfg) {
    return {
      exitCode: 2,
      status: "failed",
      message: `内部错误: 未找到平台配置 ${v.platform}`,
    };
  }

  const sourceFile = String(v.file || "").trim();
  const stem = fileStemFromSource(sourceFile);
  const bt1 = String(v.title).trim();
  const bt2 = (v.bt2 && String(v.bt2).trim()) || "";
  const bookName = (v.bookName && String(v.bookName).trim()) || stem;

  let cleanupDownload = null;
  let resolvedFile = sourceFile;
  const officialScheduledPublish = Boolean(
    v.publishAt && supportsOfficialSchedule(v.platform)
  );
  if (v.publishAt && !officialScheduledPublish) {
    return {
      exitCode: 2,
      status: "failed",
      message: `${v.platform}不支持平台官方定时发布；应用内定时队列已移除`,
    };
  }
  try {
    const resolved = await resolvePublishFile(sourceFile);
    resolvedFile = resolved.localPath;
    cleanupDownload = resolved.cleanup;
  } catch (e) {
    return {
      exitCode: 1,
      status: "failed",
      message: `读取发布素材失败: ${e && e.message ? e.message : e}`,
    };
  }

  try {
    return await runSingleFilePublishInner(
      v,
      cfg,
      {
        sourceFile,
        resolvedFile,
        stem,
        bt1,
        bt2,
        bookName,
      }
    );
  } finally {
    if (cleanupDownload) cleanupDownload();
  }
}

async function runSingleFilePublishInner(
  v,
  cfg,
  { sourceFile, resolvedFile, stem, bt1, bt2, bookName }
) {
  const effectivePublishMode = { publishMode: v.draft ? "draft" : "publish", publishToDraft: Boolean(v.draft) };
  const officialScheduledPublish = Boolean(
    v.publishAt && supportsOfficialSchedule(v.platform)
  );
  let parsedPublishAt = null;
  if (v.publishAt) {
    if (!officialScheduledPublish) {
      return {
        exitCode: 2,
        status: "failed",
        message: `${v.platform}不支持平台官方定时发布；应用内定时队列已移除`,
      };
    }
    parsedPublishAt = parseOfficialPublishAt(v.publishAt);
    if (!parsedPublishAt.ok) {
      return {
        exitCode: 2,
        status: "failed",
        message: parsedPublishAt.error,
      };
    }
  }
  if (officialScheduledPublish && effectivePublishMode.publishToDraft) {
    return {
      exitCode: 2,
      status: "failed",
      message: `${v.platform}官方定时发布不能与草稿模式同时使用`,
    };
  }

  const taskPayload = {
    taskId: Date.now() + Math.random(),
    bookName,
    textType: "local",
    data: {
      textOtherName: stem,
      bt1,
      bt2,
      bq: String(v.bq || "").trim(),
      bdText: String(v.description || "").trim(),
      creativeStatement: normalizeCreativeStatement(v.creativeStatement || ""),
    },
    url: v.platform === "头条" ? getToutiaoPublishPage(v.publishOptions?.toutiaoContentType || "video").url : cfg.upload,
    show: v.show,
    mmCliSuppressWindow: false,
    publishMode: effectivePublishMode.publishMode,
    publishToDraft: effectivePublishMode.publishToDraft,
    publishOptions: v.publishOptions || {},
    publishAt: officialScheduledPublish ? parsedPublishAt.text : "",
    officialScheduledPublish,
    closeWindowAfterPublish: v.show ? v.closeWindowAfterPublish : true,
    useragent: cfg.useragent,
    partition: v.partition,
    phone: derivePhoneForRecord(v),
    filePath: resolvedFile,
    pt: v.platform,
    reuseSessionKey: v.reuseSessionKey || "",
    reuseSessionFinal: v.reuseSessionFinal === true,
  };

  const taskId = taskPayload.taskId;
  const recordId = null;

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };



    const transport = {
      reply(channel, payload) {
        if (channel === "puppeteerFile-done") {
          if (payload && payload.taskId != null && payload.taskId !== taskId) {
            return;
          }
          if (payload && payload.skipped) {
            const message = payload.message || "用户关闭窗口，已跳过发布";
            finish({
              exitCode: 0,
              status: "skipped",
              message,
              id: recordId,
            });
            return;
          }
          const completion = resolvePublishCompletion(payload);
          const officialScheduled = Boolean(
            completion.ok && payload && payload.officialScheduled === true
          );
          finish({
            exitCode: completion.exitCode,
            status: officialScheduled ? "scheduled" : completion.status,
            scheduled: officialScheduled,
            officialScheduled,
            publishAt: officialScheduled ? parsedPublishAt.text : null,
            message: completion.message,
            id: recordId,
            publishMode: completion.savedAsDraft ? "draft" : "publish",
            outcome: payload && payload.outcome,
            diagnosticPath: payload?.diagnosticPath,
            screenshotPath: payload?.screenshotPath,
            screenshotError: payload?.screenshotError,
            needsAttention: completion.fallbackDraft || payload?.needsAttention === true,
          });
        } else if (channel === "puppeteer-noLogin") {
          if (payload && payload.taskId != null && payload.taskId !== taskId) {
            return;
          }
          const message = (payload && payload.message) || "登录态异常或未登录";
          console.error("登录态异常或未登录:", JSON.stringify(payload));
          finish({
            exitCode: 3,
            status: "failed",
            message,
            id: recordId,
            loginRequired: true,
            realSessionProbe: payload && payload.realSessionProbe === true,
            supportsQrLogin: payload && payload.supportsQrLogin === true,
            loginUrl: payload?.loginUrl,
          });
        }
      },
    };

    try {
      runPuppeteerTask(taskPayload, transport, () => {});
    } catch (error) {
      const message = `启动发布自动化失败：${
        error && error.message ? error.message : String(error)
      }`;
      console.error(message);
      finish({
        exitCode: 1,
        status: "failed",
        message,
        id: recordId,
      });
    }
  });
}
