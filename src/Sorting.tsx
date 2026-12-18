import { defaultModel } from "./AI";
import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, FolderTree, RefreshCw } from "lucide-react";
import { levels, load, parseTags, type Library, type Entry } from "./data";
import "./parsing.css";
import "./sorting.css";

const states = {
  ready: "待分类",
  running: "分析中",
  pending: "待审核",
  failed: "失败",
  archived: "已归档",
  stale: "来源已变更",
  dismissed: "已忽略",
};
type Job = {
  state: keyof typeof states;
  message: string;
  token: string;
  archived?: string;
};
type Summary = { enabled: boolean; items: Record<string, Job> };
type Detail = {
  text: string;
  token: string;
  card: {
    title: string;
    body: string;
    reason: string;
    quote: string;
    tags: string[];
    folder: string;
    level: number;
  };
  matches: {
    id: string;
    title: string;
    score: number;
    exact: boolean;
    common: string[];
  }[];
};
async function api(path = "", body?: object) {
  const r = await fetch(
    "/api/sorting" + path,
    body
      ? {
          method: "POST",
          headers: { "X-Brain": "1", "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const value = await r.json();
  if (!r.ok) throw Error(value.detail || "请求失败，请刷新");
  return value;
}

export default function Sorting({
  db,
  initial,
  commit,
  read,
}: {
  db: Library;
  initial?: string;
  commit: (db: Library) => void;
  read: (n: Entry) => void;
}) {
  const [summary, set] = useState<Summary>(),
    [id, focus] = useState(initial),
    [detail, show] = useState<Detail>(),
    [msg, say] = useState(""),
    [busy, lock] = useState(false),
    [query, search] = useState(""),
    [filter, select] = useState("全部");
  const entries = db.entries.filter(
    (n) => !n.trash && !n.source?.startsWith("智能归档 "),
  );
  const note = entries.find((n) => n.id === id);
  const job = id ? summary?.items[id] : undefined;
  const state = (n: Entry) => summary?.items[n.id]?.state || "ready";
  const pending = entries.filter((n) => state(n) === "pending").length;
  const visible = entries
    .filter(
      (n) =>
        n.title.toLowerCase().includes(query.toLowerCase()) &&
        (filter === "全部" || states[state(n)] === filter),
    )
    .sort(
      (a, b) =>
        Number(state(b) === "pending") - Number(state(a) === "pending") ||
        b.at - a.at,
    );
  async function refresh(key?: string) {
    const data: Summary = await api();
    set(data);
    show(
      key && data.items[key]?.state === "pending"
        ? await api("/" + key)
        : undefined,
    );
  }
  async function act(fn: () => Promise<void>) {
    lock(true);
    say("");
    try {
      await fn();
    } catch (e) {
      say(e instanceof Error ? e.message : "操作失败");
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void act(() => refresh(id));
  }, [id]);
  useEffect(() => {
    if (busy || detail || (id && job?.state !== "running")) return;
    const t = setInterval(
      () => void refresh(id).catch(() => say("加载失败，请刷新")),
      5000,
    );
    return () => clearInterval(t);
  }, [busy, detail, id, job?.state]);
  const jump = (key: string) => {
    const n = db.entries.find((n) => !n.trash && n.id === key);
    if (n) read(n);
    else say("资料已移除或不在当前列表，请刷新。");
  };
  function generate() {
    if (!note) return;
    void act(async () => {
      const m = await defaultModel("sorting");
      if (
        !confirm(
          "将本篇标题、正文及系统候选目录发送给 " +
            m.zone +
            " · " +
            m.model +
            " 生成分类建议。重新生成会替换旧建议，是否继续？",
        )
      )
        return;
      show(undefined);
      await api("/" + id + "/generate?version=" + m.version, {});
      await refresh(id);
    });
  }
  return (
    <fieldset className="parseCenter sorting" disabled={busy}>
      {msg && <p role="alert">{msg}</p>}
      {busy && <p role="status">正在处理，请稍候…</p>}
      {note ? (
        <>
          <div className="parseHead">
            <button
              onClick={() => {
                focus(undefined);
                show(undefined);
              }}
            >
              <ArrowLeft />
              全部资料
            </button>
            <span className="spacer" />
            <button onClick={() => read(note)}>阅读原文</button>
          </div>
          <h3>{note.title}</h3>
          <small>
            {note.folder || "收件箱"} · P{note.privacy ?? 1} ·{" "}
            {states[state(note)]}
          </small>
          {job?.message && <p role="alert">{job.message}</p>}
          {job?.archived ? (
            <p>
              <button onClick={() => jump(job.archived!)}>
                查看归档卡片
                <ChevronRight />
              </button>
            </p>
          ) : job?.state === "running" ? (
            <p>分类模型正在分析，可关闭窗口后再查看。</p>
          ) : detail ? (
            <form
              key={detail.token}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (
                  !confirm(
                    "确认在「" +
                      f.get("folder") +
                      "」新建知识卡片？保留原始资料，沿用其隐私等级。",
                  )
                )
                  return;
                void act(async () => {
                  const r = await api("/" + id + "/archive", {
                    ...Object.fromEntries(f),
                    level: Number(f.get("level")),
                    tags: parseTags(String(f.get("tags"))),
                    token: detail.token,
                    confirmed: true,
                  });
                  const latest = await load();
                  commit(latest);
                  await refresh(id);
                  const n = latest.entries.find((n) => n.id === r.id);
                  if (n) read(n);
                });
              }}
            >
              <div className="parseInfo">
                <FolderTree />
                <div>
                  <strong>建议归入 {detail.card.folder}</strong>
                  <p>{detail.card.reason}</p>
                </div>
              </div>
              <label>
                卡片标题
                <input
                  name="title"
                  required
                  maxLength={160}
                  defaultValue={detail.card.title}
                />
              </label>
              <div className="sortGrid">
                <label>
                  目标目录
                  <select
                    name="folder"
                    required
                    defaultValue={
                      db.folders.includes(detail.card.folder)
                        ? detail.card.folder
                        : ""
                    }
                  >
                    <option value="">重新选择目录</option>
                    {db.folders.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label>
                  知识等级
                  <select name="level" defaultValue={detail.card.level}>
                    {[1, 2, 3].map((l) => (
                      <option key={l} value={l}>
                        L{l} · {levels[l]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                主题标签 · 逗号分隔，最多 12 个
                <input name="tags" defaultValue={detail.card.tags.join("，")} />
              </label>
              <label>
                知识卡片
                <textarea
                  name="body"
                  required
                  rows={8}
                  maxLength={6000}
                  defaultValue={detail.card.body}
                />
              </label>
              <details>
                <summary>核对原文 · 已匹配引文</summary>
                <pre>{detail.text}</pre>
              </details>
              <blockquote>{detail.card.quote}</blockquote>
              <strong>重复与关联 · 本机比对</strong>
              {!detail.matches.length && <p>未发现明显关联资料。</p>}
              {detail.matches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="parseItem"
                  onClick={() => jump(m.id)}
                >
                  <div>
                    {m.title}
                    <small>
                      {m.exact
                        ? "附件或正文相同，请避免重复归档"
                        : m.score >= 75
                          ? "高度相似，请核对"
                          : "相关线索"}{" "}
                      · 文本重合 {m.score}% {m.common.join(" / ")}
                    </small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
              <div className="parseHead">
                <button
                  type="button"
                  onClick={() => {
                    if (confirm("忽略本次建议？原始资料保持不变。"))
                      void act(async () => {
                        await api(
                          "/" + id + "/dismiss?token=" + detail.token,
                          {},
                        );
                        await refresh(id);
                      });
                  }}
                >
                  忽略
                </button>
                <button type="button" onClick={generate}>
                  重新生成
                </button>
                <span className="spacer" />
                <button className="primary">确认归档</button>
              </div>
            </form>
          ) : (
            summary && (
              <>
                <pre>
                  {note.body.slice(0, 800) || "暂无正文，请先解析或转写。"}
                </pre>
                <button
                  className="primary"
                  onClick={generate}
                  disabled={
                    !note.body.trim() ||
                    note.privacy === 3 ||
                    note.body.length > 24000
                  }
                >
                  生成分类建议
                </button>
                <p>
                  按分类路由选择模型，最多 24,000 字符。P2 需逐篇授权，P3
                  禁止发送。
                </p>
              </>
            )
          )}
        </>
      ) : (
        <>
          <div className="parseInfo">
            <FolderTree />
            <div>
              <strong>{pending} 篇待审核</strong>
              <p>
                新入库的 P0、P1 原始资料有正文后，由已授权的本机或局域网分类模型
                生成建议。确认后新建卡片并回链原文。
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={!!summary?.enabled}
                  disabled={!summary}
                  onChange={(e) => {
                    const on = e.target.checked;
                    void act(async () => {
                      await api("/automatic?enabled=" + on, {});
                      await refresh();
                    });
                  }}
                />{" "}
                自动分类 · 恢复后补处理暂停期间的新资料
              </label>
            </div>
          </div>
          <div className="parseHead">
            <input
              placeholder="按标题搜索"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="分类状态"
              value={filter}
              onChange={(e) => select(e.target.value)}
            >
              {["全部", ...Object.values(states)].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <button title="刷新分类" onClick={() => act(() => refresh())}>
              <RefreshCw />
            </button>
          </div>
          {visible.map((n) => (
            <button
              className="parseItem"
              key={n.id}
              onClick={() => focus(n.id)}
            >
              <div>
                {n.title}
                <small>
                  {n.folder || "收件箱"} · P{n.privacy ?? 1}
                </small>
              </div>
              <span className={state(n) === "pending" ? "accent" : ""}>
                {states[state(n)]}
              </span>
              <ChevronRight />
            </button>
          ))}
          {!visible.length && <p>暂无匹配资料</p>}
        </>
      )}
    </fieldset>
  );
}
