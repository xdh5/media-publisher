"use strict";

import fs from "fs";
import path from "path";
import { resolveMatrixRoot } from "./matrixDataPaths";

/** 只读旧账号记录，供账号查询和代理配置共用；登录会话由账号组目录管理。 */
export function readBrowserAccountRecords() {
  const directory = path.join(process.env.MEDIA_PUBLISHER_DIR || resolveMatrixRoot(), "data", "account");
  if (!fs.existsSync(directory)) return [];
  const accounts = new Map();
  for (const name of fs.readdirSync(directory).filter(name => name.endsWith(".json"))) {
    let records;
    try {
      records = JSON.parse(fs.readFileSync(path.join(directory, name), "utf8"));
    } catch {
      continue;
    }
    if (!Array.isArray(records)) continue;
    for (const record of records) {
      if (!record || !record.phone || !record.pt) continue;
      const key = `${record.phone}__${record.pt}`;
      const previous = accounts.get(key);
      if (!previous || (record.createTime || 0) > (previous.createTime || 0)) accounts.set(key, record);
    }
  }
  return [...accounts.values()];
}
