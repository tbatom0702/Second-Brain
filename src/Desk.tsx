import { useState, useEffect, useLayoutEffect, type ReactNode } from "react";
import type { Entry } from "./data";
import { Sparkles, Plus, ArrowUpRight, Trash2 } from "lucide-react";
import "./desk.css";

type Item = {
  title: string;
  owner: string;
  due: string | null;
  quote: string;
  done: boolean;
};
type List = { items: Item[]; revision: number; digest: string };
type Props = {
  doc: Entry;
  children: ReactNode;
  citation?: { id: string; line: number };
  go: (line: number) => void;
  ai: () => void;
  deep: () => void;
};

export function Desk(p: Props) {
  const f = p.doc.file;
  if (
    p.doc.trash ||
    !f ||
    !("digest" in f) ||
    !/\.(docx?|xlsx?|pptx?|pdf|txt|md)$/i.test(f.name)
  )
    return p.children;
  return <Reader key={f.digest} {...p} digest={f.digest} />;
}

function Reader({
  doc,
  children,
  citation,
  go,
  ai,
  deep,
  digest,
}: Props & { digest: string }) {
  const [tab, show] = useState("正文"),
    [raw, setRaw] = useState("正在读取…"),
    [list, update] = useState<List>(),
    [status, feedback] = useState(""),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const url = "/api/parsing/" + doc.id;
  const [suggestions, suggest] = useState<Item[]>([]);
  useEffect(() => {
    if (tab !== "行动事项") return;
    let active = true;
    fetch("/api/reviews/suggestions/" + doc.id)
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((items) => {
        if (active) suggest(items);
      })
      .catch(() => {
        if (active) warn("AI 建议读取失败");
      });
    return () => {
      active = false;
    };
  }, [doc.id, tab]);
  function set(value: List) {
    update(value);
    feedback("有未保存的修改，切换文档前请保存");
  }
  useLayoutEffect(() => {
    if (citation?.id === doc.id) show("正文");
  }, [citation, doc.id]);
  useEffect(() => {
    let active = true;
    fetch(url)
      .then((r) => r.json())
      .then((d) => {
        if (active) setRaw(d.text || "暂无快照，请先完成解析。");
      })
      .catch(() => {
        if (active) setRaw("快照读取失败");
      });
    fetch(url + "/actions")
      .then((r) => r.json())
      .then((d) => {
        if (d.digest !== digest) throw Error();
        if (active) update(d);
      })
      .catch(() => {
        if (active) warn("事项加载失败，请刷新");
      });
    return () => {
      active = false;
    };
  }, [url, digest]);
  async function save(items: Item[]) {
    if (!list || busy) return;
    lock(true);
    warn("");
    try {
      const r = await fetch(url + "/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Brain": "1" },
        body: JSON.stringify({ ...list, items }),
      });
      if (!r.ok)
        throw Error(
          r.status === 409
            ? "版本冲突，请刷新后核对"
            : "未保存，请检查输入后重试",
        );
      update(await r.json());
      feedback("已保存");
    } catch (e) {
      warn(e instanceof Error ? e.message : "保存失败");
    } finally {
      lock(false);
    }
  }
  const lines = doc.body
    .split("\n")
    .map((s, i) => ({ text: s.trim(), line: i + 1 }))
    .filter((x) => x.text);
  const groups = [
    ["会议概况", /^(会议主持人|会议主题|参会人员|会议时间|记录人|会议地点)/],
    ["问题与风险", /不足|缺失|问题|风险|未纳入|未参与|无分级|不支持|尚未/],
    ["决议线索", /决定|决议|确认通过|一致同意/],
    [
      "待确认建议",
      /需安装|需要|建议|应当|应提升|应对|必须|负责落实|计划于|待办|应按|需进行|应建立|应统一|应确保|应加强|需在|需由|后[，,]应/,
    ],
  ] as const;
  function add(quote = "") {
    if (!list) return;
    show("行动事项");
    set({
      ...list,
      items: [
        { title: quote, quote, owner: "", due: null, done: false },
        ...list.items,
      ],
    });
  }
  const items = list?.items || [];
  const available = suggestions.filter(
    (x) => !items.some((y) => y.title === x.title),
  );
  const compare = tab === "对照";
  return (
    <section className="readingDesk">
      <div className="deskBar">
        {["正文", "原件预览", "对照", "会议分析", "行动事项"].map((t) => (
          <button key={t} aria-pressed={t === tab} onClick={() => show(t)}>
            {t}
            {t === "行动事项" && items.length
              ? " " + items.filter((i) => i.done).length + "/" + items.length
              : ""}
          </button>
        ))}
        <button onClick={deep}>深度分析</button>
        <button onClick={ai}>
          <Sparkles />
          AI 分析
        </button>
      </div>
      <div className={compare ? "paired" : ""}>
        {(tab === "原件预览" || compare) && (
          <div className="sheet">
            <small>原附件解析快照 · 内容重排，版式以下载原件为准</small>
            {raw
              .split("\n")
              .filter((s) => s.trim())
              .map((s, i) =>
                s.includes("\t") ? (
                  <div className="cells" key={i}>
                    {s.split("\t").map((c, j) => (
                      <span key={j}>{c}</span>
                    ))}
                  </div>
                ) : (
                  <p key={i}>{s}</p>
                ),
              )}
          </div>
        )}
        <div hidden={!compare && tab !== "正文"}>
          {compare && <small>当前知识库正文</small>}
          {children}
        </div>
      </div>
      {tab === "会议分析" && (
        <>
          <small>本机关键词筛选 · 点击引文定位正文，添加后需手动保存</small>
          {groups.map(([name, re]) => {
            const hits = lines.filter((x) => re.test(x.text));
            return (
              <div key={name}>
                <h3>
                  {name} · {hits.length}
                </h3>
                {!hits.length && <small>未匹配到明确表述</small>}
                {hits.map(({ text, line }) => (
                  <div key={line} className="evidence">
                    <button onClick={() => go(line)}>
                      <ArrowUpRight />
                      {text}
                    </button>
                    <button
                      title="加入行动事项"
                      disabled={
                        busy ||
                        !list ||
                        items.length >= 100 ||
                        items.some((x) => x.quote === text.slice(0, 500))
                      }
                      onClick={() => add(text.slice(0, 500))}
                    >
                      <Plus />
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </>
      )}
      {tab === "行动事项" && (
        <>
          <small role="status">
            {status || "仅保存在当前附件下，修改后点击保存。"}
          </small>
          {error && <p role="alert">{error}</p>}
          {list && (
            <fieldset disabled={busy}>
              {!!available.length && (
                <details open style={{ width: "100%" }}>
                  <summary>AI 行动建议 · {available.length} 条待核对</summary>
                  <small>
                    来自最近 20
                    份待审核或已归档报告。核实责任人和期限后再保存，驳回报告不会删除已保存事项。
                  </small>
                  {available.map((x) => (
                    <div key={x.title} className="evidence">
                      <div style={{ flex: 1 }}>
                        {x.title}
                        <br />
                        <small>依据 · {x.quote}</small>
                      </div>
                      <button
                        disabled={items.length >= 100}
                        onClick={() => set({ ...list, items: [x, ...items] })}
                      >
                        加入草稿
                      </button>
                    </div>
                  ))}
                </details>
              )}
              {items.map((item, i) => {
                const source =
                  item.quote &&
                  lines.find((x) => x.text.startsWith(item.quote));
                const change = (patch: Partial<Item>) =>
                  set({
                    ...list,
                    items: items.map((x, j) =>
                      i === j ? { ...x, ...patch } : x,
                    ),
                  });
                return (
                  <div key={i} className="taskLine">
                    <input
                      type="checkbox"
                      aria-label="完成"
                      checked={item.done}
                      onChange={(e) => change({ done: e.target.checked })}
                    />
                    <textarea
                      aria-label="事项"
                      maxLength={500}
                      value={item.title}
                      placeholder="行动事项"
                      onChange={(e) => change({ title: e.target.value })}
                    />
                    <button
                      title="移除事项"
                      onClick={() =>
                        set({ ...list, items: items.filter((_, j) => j !== i) })
                      }
                    >
                      <Trash2 />
                    </button>
                    <input
                      placeholder="负责人"
                      maxLength={80}
                      value={item.owner}
                      onChange={(e) => change({ owner: e.target.value })}
                    />
                    <input
                      aria-label="截止日期"
                      type="date"
                      value={item.due || ""}
                      onChange={(e) => change({ due: e.target.value || null })}
                    />
                    {source ? (
                      <button onClick={() => go(source.line)}>查看依据</button>
                    ) : (
                      item.quote && <small>原引文已变更 · {item.quote}</small>
                    )}
                  </div>
                );
              })}
              <button disabled={items.length >= 100} onClick={() => add()}>
                <Plus />
                新增事项
              </button>
              <button
                className="primary"
                disabled={items.some((x) => !x.title.trim())}
                onClick={() => save(items)}
              >
                保存事项
              </button>
            </fieldset>
          )}
        </>
      )}
    </section>
  );
}
