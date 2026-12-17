import { openDB } from "idb";

export type Entry = {
  id: string;
  title: string;
  body: string;
  folder: string;
  at: number;
  star?: boolean;
  trash?: boolean;
  file?: File;
};
export type Library = {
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
export async function load(): Promise<Library> {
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
export async function save(next: Library) {
  const tx = (await db).transaction("library", "readwrite");
  const current = await tx.store.get("current");
  if (current?.revision !== next.revision)
    throw Error("其他页面已修改资料，请复制未保存的内容后刷新。");
  const data = { ...next, revision: next.revision + 1 };
  await tx.store.put(data, "current");
  await tx.done;
  return data;
}
