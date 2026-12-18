import { openDB } from "idb";

export type StoredFile = { digest: string; name: string; type: string };
export type Entry = {
  id: string;
  title: string;
  body: string;
  folder: string;
  at: number;
  tags?: string[];
  level?: number;
  privacy?: number;
  pinned?: boolean;
  created?: number;
  source?: string;
  star?: boolean;
  trash?: boolean;
  file?: File | StoredFile;
};
export type Library = {
  routes?: Record<string,string>;
  folders: string[];
  entries: Entry[];
  revision: number;
  history: Entry[];
};
const folders = ["第二大脑", "内容创作", "AI 与技术", "个人成长"];
const initial = [
  [
    "第二大脑的架构与实施路线",
    0,
    "网页负责采集、管理和阅读，个人资料由独立数据库保存。",
    "## 第一阶段\n先跑通记录、分类、检索和阅读。每次修改留下版本，回收站支持恢复。\n\n## 正式部署方案\n- React 与 TypeScript 构建网页\n- FastAPI 负责业务接口\n- PostgreSQL 存储记录和版本\n- 原始文件单独保存\n\n后续按需接入商用 AI。Khoj 仅作产品参考。",
  ],
  [
    "小青视频开场实验",
    1,
    "先展示成片，再讲步骤。这个开场方式能否提高前段留存？",
    "## 实验草案\n选择主题、时长和受众接近的作品，分别记录前段留存与完播率。保留发布时间、选题和流量来源。\n\n## 当前判断\n尚未验证留存效果。单期改动需另行确认后才能写入通用工作流。",
  ],
  [
    "商用 AI 接入与隐私边界",
    2,
    "对话和复盘使用正式授权的商用接口，按资料范围控制外发。",
    "## 接入前检查\n- 核对订阅是否包含接口调用权限\n- 密钥仅保存在服务端\n- 发送前列出选中的资料片段\n- 保存调用成本和来源标识\n\n未授权资料默认留在本机。",
  ],
  [
    "每周复盘的七个问题",
    3,
    "回看过去一周的行动，分清已验证的经验和仍需验证的想法。",
    "1. 我这一周主要在思考什么？\n2. 哪些问题反复出现？\n3. 哪些投入还没产生结果？\n4. 哪些经验可以沉淀为流程？\n5. 哪些想法还没行动？\n6. 哪些旧判断需要修正？\n7. 下周最重要的验证是什么？",
  ],
  [
    "知识分级与归档规则",
    0,
    "从原始记录到决策原则，保留每次提炼的证据。",
    "- L0 原始资料\n- L1 标准化记录\n- L2 结构化信息\n- L3 候选知识\n- L4 核心知识\n- L5 决策原则\n\n只有本人确认才能升级到 L4 或 L5。",
  ],
  [
    "微信语音采集验证清单",
    2,
    "检查账号绑定、原音获取、断线补收与重复消息。",
    "## 验证步骤\n发送普通语音、带人名和数字的语音，核对原音和转写结果。断开网络后再重连，检查是否丢失或重复入库。\n\n保留原始音频、原始转写和修订文本。",
  ],
  [
    "决策记录模板",
    3,
    "写下做决定时的依据，等结果出现后再回头复盘。",
    "## 事前\n背景、选项、预期收益、可能风险、验证日期。\n\n## 事后\n实际结果、外部影响、判断偏差、下次调整。",
  ],
] as const;
const db = openDB("brain-web", 1, {
  upgrade(d) {
    d.createObjectStore("library");
  },
});
async function localSeed(): Promise<Library> {
  const d = await db;
  const tx = d.transaction("library", "readwrite");
  let data = await tx.store.get("current");
  if (!data) {
    data = {
      revision: 0,
      folders,
      history: [],
      entries: initial.map(([title, f, lead, text], i) => ({
        id: crypto.randomUUID(),
        title,
        folder: folders[f],
        body: lead + "\n\n" + text,
        star: i === 0 || i === 3,
        at: Date.now() - i,
      })),
    };
    await tx.store.add(data, "current");
  }
  await tx.done;
  return data;
}

async function api<T>(path: string, body?: FormData | object): Promise<T> {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: {
            "X-Brain": "1",
            ...(body instanceof FormData
              ? {}
              : { "Content-Type": "application/json" }),
          },
          body: body instanceof FormData ? body : JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  if (res.status === 409)
    throw Error("其他页面已修改资料，请复制未保存的内容后刷新。");
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail;
    throw Error(typeof detail === "string" ? detail : "本机数据库暂不可用");
  }
  return res.json();
}
export async function storeNote(n: Entry): Promise<Entry> {
  if (!(n.file instanceof File)) return n;
  const body = new FormData();
  body.append("file", n.file);
  const { digest } = await api<{ digest: string }>("files", body);
  const hash = await crypto.subtle.digest(
    "SHA-256",
    await n.file.arrayBuffer(),
  );
  if (
    Array.from(new Uint8Array(hash), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("") !== digest
  )
    throw Error("附件校验失败");
  return { ...n, file: { digest, name: n.file.name, type: n.file.type } };
}
export async function load(): Promise<Library> {
  const server = await api<Library | null>("library");
  const source = await db;
  const cached: Library | undefined = await source.get("library", "current");
  if (
    server &&
    (!cached || (await source.get("library", "migrated")) === cached.revision)
  )
    return server;
  const local = cached || (await localSeed());
  const known = new Set(server?.entries.map((n) => n.id));
  const fresh = local.entries.filter((n) => !known.has(n.id));
  if (
    server &&
    fresh.length &&
    !confirm(
      "当前浏览器有 " +
        fresh.length +
        " 条旧记录。是否追加到本机数据库？取消将只查看数据库，旧记录仍保留。",
    )
  )
    return server;
  const entries: Entry[] = [],
    history: Entry[] = [];
  const ids = new Set(fresh.map((n) => n.id));
  for (const n of fresh) entries.push(await storeNote(n));
  for (const h of local.history)
    if (ids.has(h.id)) history.push(await storeNote(h));
  if (!server || entries.length)
    await api("library", {
      action: "import",
      revision: server?.revision ?? 0,
      folders: local.folders,
      entries,
      history,
    });
  const check = await api<Library>("library");
  const verified = (n: Entry, rows: Entry[]) =>
    rows.some(
      (v) =>
        n.id === v.id &&
        n.at === v.at &&
        n.title === v.title &&
        n.body === v.body &&
        n.folder === v.folder &&
        !!n.star === !!v.star &&
        !!n.trash === !!v.trash &&
        (n.file as StoredFile)?.digest === (v.file as StoredFile)?.digest,
    );
  if (
    !local.entries.every((n) =>
      verified(entries.find((e) => e.id === n.id) ?? n, check.entries),
    ) ||
    !history.every((n) => verified(n, check.history))
  )
    throw Error("旧资料和数据库记录不一致，请先保留浏览器数据，核对后再合并。");
  await source.put("library", local.revision, "migrated");
  return check;
}

export async function save(next: Library, previous: Library) {
  const folder = next.folders.length > previous.folders.length;
  const first = folder ? undefined : await storeNote(next.entries[0]);
  const editing =
    next.history.length > previous.history.length ||
    next.entries.length > previous.entries.length;
  const { revision } = await api<{ revision: number }>("library", {
    revision: previous.revision,
    confirm_core: editing && (first?.level ?? 0) >= 4,
    action: folder ? "folder" : editing ? "save" : "toggle",
    folders: folder ? next.folders.slice(-1) : [],
    entries: first ? [first] : [],
  });
  return {
    ...next,
    revision,
    entries: first ? [first, ...next.entries.slice(1)] : next.entries,
  };
}

export function organize(revision: number, mutation: object) {
  return api<Library>("organize", { revision, ...mutation });
}
export const levels = [
  "原始数据",
  "标准记录",
  "结构化信息",
  "候选知识",
  "核心知识",
  "决策原则",
];
export const privacyNames = ["公开", "普通个人", "敏感", "高度机密"];
export const parseTags = (t: string) => [
  ...new Set(
    t
      .split(/[,，、\n]/)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];
export const parents = (path: string) =>
  path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"));
