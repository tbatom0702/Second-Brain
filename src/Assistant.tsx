import { configuration, Cloud } from "./AI";
import { Settings2 } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import {
  Sparkles,
  ArrowUp,
  BookOpen,
  Library,
  Network,
  TextQuote,
  X,
  ListTree,
  ChevronRight,
  MessageSquarePlus,
} from "lucide-react";
import type { Entry } from "./data";

type Reply = {
  question: string;
  results: { id: string; text: string; line: number }[];
};
export function Assistant({
  doc,
  entries,
  read,
  close,
  manage,
  version,
}: {
  doc?: Entry;
  entries: Entry[];
  read: (n: Entry, line: number) => void;
  close: () => void;
  manage: () => void;
  version: number;
}) {
  const [all, scope] = useState(!doc),
    [input, write] = useState(""),
    [log, set] = useState<Reply[]>([]);
  const [config, update] =
    useState<Awaited<ReturnType<typeof configuration>>>();
  const [choice, select] = useState(localStorage.getItem("aiModel"));
  const [session, clear] = useState(0);
  const models = config?.models.filter((m) => m.enabled) || [];
  const selected = models.find((m) =>
    choice === null ? m.id === config?.routes.chat.target : m.id === choice,
  );
  useEffect(() => {
    let active = true;
    configuration()
      .then((data) => {
        if (active) update(data);
      })
      .catch(() => {
        if (active) update(undefined);
      });
    return () => {
      active = false;
    };
  }, [version]);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (area.current) area.current.scrollTop = area.current.scrollHeight;
  }, [log]);
  function run(question: string, mode = "find") {
    const q = question.trim();
    if (!q) return;
    const source = mode === "related" || all || !doc ? entries : [doc];
    const results = source
      .flatMap((n) => {
        const lines = n.body
          .split("\n")
          .map((x, i) => ({ text: x.trim(), line: i + 1 }))
          .filter((x) => x.text);
        const title = { text: n.title, line: 0 };
        const parts =
          mode === "outline"
            ? lines.filter((x) => /^#{1,6} /.test(x.text))
            : mode === "excerpt"
              ? lines.filter((x) => !x.text.startsWith("#")).slice(0, 2)
              : mode === "related"
                ? doc &&
                  n.id !== doc.id &&
                  doc.folder &&
                  doc.folder === n.folder
                  ? [lines[0] || title]
                  : []
                : [title, ...lines].filter((x) =>
                    x.text.toLowerCase().includes(q.toLowerCase()),
                  );
        return parts.map((part) => ({ id: n.id, ...part }));
      })
      .slice(0, 12);
    set([...log, { question: q, results }]);
    write("");
  }
  return (
    <aside className="assistant" aria-label="AI 助手">
      <div className="bar">
        <Sparkles className="accent" />
        <strong>AI 助手</strong>
        <span className="spacer" />
        <button
          title="清空对话"
          onClick={() => {
            set([]);
            clear((v) => v + 1);
          }}
        >
          <MessageSquarePlus />
        </button>
        <button title="收起助手" onClick={close}>
          <X />
        </button>
      </div>
      <div className="picker">
        <select
          aria-label="切换模型"
          value={choice === null ? "follow" : selected?.id || ""}
          onChange={(e) => {
            if (e.target.value === "follow") {
              localStorage.removeItem("aiModel");
              select(null);
              return;
            }
            select(e.target.value);
            localStorage.setItem("aiModel", e.target.value);
          }}
        >
          <option value="follow">
            跟随路由 ·{" "}
            {models.find((m) => m.id === config?.routes.chat.target)?.model ||
              "暂停"}
          </option>
          <option value="">本地原文检索</option>
          {models.map((m) => (
            <option value={m.id} key={m.id}>
              {m.provider} · {m.model}
            </option>
          ))}
        </select>
        <button title="AI 管理中心" onClick={manage}>
          <Settings2 />
        </button>
      </div>
      {selected ? (
        <Cloud
          key={selected.id + session + ":" + version + ":" + doc?.at}
          model={selected}
          doc={doc}
          entries={entries}
          read={read}
          manage={manage}
        />
      ) : (
        <>
          <div className="thread" ref={area} aria-live="polite">
            {!log.length && (
              <div className="welcome">
                <svg
                  viewBox="0 0 64 64"
                  width="58"
                  height="58"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="blue" x2="1" y2="1">
                      <stop stopColor="#78c3ff" />
                      <stop offset=".6" stopColor="#5275f6" />
                      <stop offset="1" stopColor="#9062f5" />
                    </linearGradient>
                  </defs>
                  <path
                    fill="url(#blue)"
                    d="M28 6Q32 30 54 33Q31 38 28 60Q24 37 2 33Q24 29 28 6M50 1Q52 12 63 14Q52 16 50 27Q48 16 37 14Q48 12 50 1"
                  />
                </svg>
                <h2>{doc ? "一起阅读这篇笔记" : "探索你的知识库"}</h2>
                <small>当前仅在本机查找，不会发送资料</small>
                {!models.length && (
                  <button className="prompt" onClick={manage}>
                    <Settings2 />
                    配置商用模型
                    <ChevronRight />
                  </button>
                )}
                {(
                  [
                    [TextQuote, "摘录开头段落", "excerpt"],
                    [ListTree, "查看文档大纲", "outline"],
                    ...(doc ? [[Network, "查找同分类笔记", "related"]] : []),
                  ] as [typeof TextQuote, string, string][]
                ).map(([Icon, text, mode]) => (
                  <button
                    className="prompt"
                    key={mode}
                    onClick={() => run(text, mode)}
                  >
                    <Icon />
                    {text}
                    <ChevronRight />
                  </button>
                ))}
              </div>
            )}
            {log.map((turn, i) => (
              <div key={i}>
                <p className="bubble">{turn.question}</p>
                <small>
                  本地检索 ·{" "}
                  {turn.results.length
                    ? "原文片段（最多 12 条）"
                    : "没有匹配内容"}
                </small>
                {turn.results.map(({ id, text, line }, k) => {
                  const n = entries.find((x) => x.id === id);
                  return (
                    n && (
                      <button
                        className="citation"
                        key={k}
                        onClick={() => read(n, line)}
                      >
                        {text}
                        <small>
                          [{k + 1}] {n.title}
                        </small>
                      </button>
                    )
                  );
                })}
              </div>
            ))}
          </div>
          <div className="composer">
            <div>
              <button
                className="scope"
                disabled={!doc}
                onClick={() => scope(!all)}
              >
                {all ? <Library /> : <BookOpen />}
                {all ? "全部知识" : "当前文档"}
                {doc ? " ⇄" : ""}
              </button>
              <textarea
                rows={2}
                value={input}
                aria-label="检索原文"
                onChange={(e) => write(e.target.value)}
                placeholder="输入关键词，查找原文…"
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    run(input);
                  }
                }}
              />
              <div>
                <small>本地检索</small>
                <button
                  title="发送"
                  disabled={!input.trim()}
                  className="send"
                  onClick={() => run(input)}
                >
                  <ArrowUp />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
