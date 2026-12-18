import { defaultModel } from "./AI";
import { useEffect, useState } from "react";
import { ScanText, ChevronRight, ArrowLeft, RefreshCw } from "lucide-react";
import { load, save, type Library, type Entry } from "./data";
import "./parsing.css";

const states = {
  missing: "未解析",
  queued: "排队中",
  running: "解析中",
  done: "已完成",
  empty: "无文字",
  failed: "失败",
};
type Item = {
  digest: string;
  id: string;
  title: string;
  folder: string;
  kind: string;
  state: keyof typeof states;
  message: string;
  count: number;
};
async function api(path = "", body?: object) {
  const response = await fetch(
    "/api/parsing" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Brain": "1" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!response.ok)
    throw Error((await response.json()).detail || "请求失败，请刷新解析中心");
  return response.json();
}
export default function Parsing({
  commit,
  read,
  initial,
}: {
  commit: (d: Library) => void;
  read: (n: Entry) => void;
  initial?: string;
}) {
  const [items, list] = useState<Item[]>([]),
    [id, focus] = useState(initial),
    [text, show] = useState(""),
    [filter, select] = useState("全部"),
    [busy, lock] = useState(false),
    [msg, say] = useState("");
  const [query, search] = useState("");
  const [caption, describe] = useState("");
  const item = items.find((i) => i.id === id);
  const pending = items.filter(
    (i) => i.state === "missing" || i.state === "failed",
  );
  const visible = items.filter(
    (i) =>
      (filter === "全部" || filter === states[i.state]) &&
      i.title.toLowerCase().includes(query.toLowerCase()),
  );
  async function refresh() {
    const data: Item[] = await api();
    list(data);
    if (data.some((i) => i.state === "done")) commit(await load());
  }
  useEffect(() => {
    let live = true;
    let completed = "";
    async function poll() {
      try {
        const rows: Item[] = await api();
        if (live) list(rows);
        const next = rows
          .filter((i) => i.state === "done")
          .map((i) => i.id)
          .join(",");
        if (live && next !== completed) {
          const current = await load();
          if (live) {
            commit(current);
            completed = next;
          }
        }
      } catch {
        if (live) say("读取失败，请检查服务");
      }
    }
    poll();
    const t = setInterval(poll, 4000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    let live = true;
    show("");
    if (item?.count)
      api("/" + item.id)
        .then((r) => {
          if (live) show(r.text);
        })
        .catch(() => say("读取结果失败"));
    return () => {
      live = false;
    };
  }, [id, item?.state, item?.count]);
  async function act(fn: () => Promise<void>) {
    lock(true);
    say("");
    try {
      await fn();
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  function queue(rows: Item[]) {
    void act(async () => {
      const r = await api("/queue", { ids: rows.map((i) => i.id) });
      say(r.count + " 份已加入本机队列");
      await refresh();
    });
  }
  return (
    <fieldset disabled={busy} className="parseCenter">
      {msg && <p role="status">{msg}</p>}
      {item ? (
        <>
          <div className="parseHead">
            <button
              onClick={() => {
                focus(undefined);
                describe("");
                say("");
              }}
            >
              <ArrowLeft />
              返回
            </button>
            <strong>{item.title}</strong>
          </div>
          <small>
            {item.folder || "收件箱"} · {states[item.state]} · {item.count} 字符
          </small>
          <p>{item.message}</p>
          {item.kind === "image" && (
            <>
              <img
                src={"/api/images/" + item.digest}
                alt="待核对图片"
                style={{ maxWidth: "100%", maxHeight: 220 }}
              />
              <p>OCR 只识别可见文字，请对照原图核实人名和数字。</p>
              <button
                className="accent"
                onClick={() =>
                  act(async () => {
                    const m = await defaultModel("vision");
                    if (!m.vision)
                      throw Error("图片路由未启用图片理解，不会切换到其他模型");
                    if (
                      !confirm(
                        "把此图的缩放副本发送至 " +
                          m.zone +
                          " · " +
                          m.model +
                          " 生成描述？不会自动写入笔记。",
                      )
                    )
                      return;
                    say("正在分析图像…");
                    const result = await api("/" + item.id + "/describe", {
                      digest: item.digest,
                      version: m.version,
                      confirmed: true,
                    });
                    describe(result.text);
                    say("");
                  })
                }
              >
                AI 看图
              </button>
              {caption && (
                <>
                  <pre>{caption}</pre>
                  <button
                    onClick={() =>
                      act(async () => {
                        const d = await load(),
                          n = d.entries.find((v) => v.id === item.id);
                        if (
                          !n ||
                          n.trash ||
                          !n.file ||
                          !("digest" in n.file) ||
                          n.file.digest !== item.digest
                        )
                          throw Error("附件已变化，请重新打开");
                        if (
                          !confirm(
                            "确认将描述附加到当前笔记？" +
                              ((n.level ?? 0) >= 4
                                ? "这将更新已审核的核心知识。"
                                : ""),
                          )
                        )
                          return;
                        const changed = {
                          ...n,
                          at: Date.now(),
                          body: (
                            n.body +
                            "\n\n## 图片描述\n\n" +
                            caption
                          ).trim(),
                        };
                        const next = await save(
                          {
                            ...d,
                            entries: [
                              changed,
                              ...d.entries.filter((v) => v.id !== n.id),
                            ],
                            history: [n, ...d.history],
                          },
                          d,
                        );
                        commit(next);
                        read(changed);
                      })
                    }
                  >
                    确认追加到笔记
                  </button>
                </>
              )}
            </>
          )}
          {text && (
            <>
              <strong>
                {item.state === "done" ? "解析原文" : "上次成功结果"}
              </strong>
              <pre>{text}</pre>
            </>
          )}
          <div className="parseHead">
            {item.state !== "running" && item.state !== "queued" && (
              <button onClick={() => queue([item])}>
                <RefreshCw />
                {item.count ? "重新解析" : "开始解析"}
              </button>
            )}
            {text && (
              <button
                onClick={() =>
                  act(async () => {
                    await navigator.clipboard.writeText(text);
                    say("已复制");
                  })
                }
              >
                复制正文
              </button>
            )}
            <span className="spacer" />
            <button
              className="primary"
              onClick={() =>
                act(async () => {
                  const d = await load();
                  commit(d);
                  const n = d.entries.find((n) => n.id === item.id);
                  if (n) read(n);
                })
              }
            >
              打开笔记
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="parseInfo">
            <ScanText />
            <div>
              <strong>本机离线解析</strong>
              <p>
                新附件自动提取文字，保留原件。仅填入空白的 L0–L3
                正文，不覆盖已有内容。模型读取仍需授权。
              </p>
            </div>
          </div>
          <div className="parseHead">
            <input
              aria-label="搜索附件"
              placeholder="搜索附件"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="解析状态"
              value={filter}
              onChange={(e) => select(e.target.value)}
            >
              {["全部", ...Object.values(states)].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <button title="刷新解析中心" onClick={() => act(refresh)}>
              <RefreshCw />
            </button>
            <button
              className="primary"
              disabled={!pending.length}
              onClick={() =>
                confirm("补解析全部未解析或失败的附件（本批最多 100 份）？") &&
                queue(pending.slice(0, 100))
              }
            >
              批量补解析 · {Math.min(100, pending.length)}
            </button>
          </div>
          <small>
            共 {items.length} 份 · 已提取文字{" "}
            {items.filter((i) => i.state === "done").length} 份 · 无文字{" "}
            {items.filter((i) => i.state === "empty").length} 份
          </small>
          {!visible.length && (
            <p>
              暂无匹配附件。支持 Word、PDF、Excel、PowerPoint、图片、TXT 和
              Markdown。
            </p>
          )}
          {visible.map((i) => (
            <button
              className="parseItem"
              key={i.id}
              onClick={() => {
                say("");
                focus(i.id);
              }}
            >
              <b>{i.kind === "image" ? "OCR" : i.kind.toUpperCase()}</b>
              <div>
                <strong>{i.title}</strong>
                <small>
                  {i.folder || "收件箱"} · {i.count} 字符
                </small>
              </div>
              <span className={i.state}>{states[i.state]}</span>
              <ChevronRight />
            </button>
          ))}
        </>
      )}
    </fieldset>
  );
}
