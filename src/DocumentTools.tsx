import { useState, useMemo } from "react";
import { diffLines } from "diff";
import { ListTree, Link2, CornerDownLeft } from "lucide-react";
import type { Entry } from "./data";
import { Attributes } from "./Knowledge";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { visit } from "unist-util-visit";
import { toString } from "mdast-util-to-string";

export const imagePath = /^\/api\/images\/[a-f0-9]{64}$/;
export const noteKey = (href = "") => /^#note-([a-f0-9-]{36})$/.exec(href)?.[1];
const parser = unified().use(remarkParse).use(remarkGfm);
function inspect(body: string) {
  const headings: { text: string; line: number; depth: number }[] = [];
  const links = new Set<string>();
  const root = parser.parse(body);
  visit(root, "heading", (node) => {
    headings.push({
      text: toString(node),
      depth: node.depth,
      line: node.position?.start.line ?? 1,
    });
  });
  visit(root, "link", (node) => {
    const id = noteKey(node.url);
    if (id) links.add(id);
  });
  return { headings, links };
}
export function Outline({
  body,
  go,
}: {
  body: string;
  go: (line: number) => void;
}) {
  const { headings } = useMemo(() => inspect(body), [body]);
  if (!headings.length) return null;
  return (
    <details className="toc">
      <summary>
        <ListTree />
        文档大纲 · {headings.length}
      </summary>
      {headings.map((h) => (
        <button
          type="button"
          key={h.line}
          style={{ paddingLeft: 8 + (h.depth - 1) * 12 }}
          onClick={() => go(h.line)}
        >
          {h.text || "空标题"}
        </button>
      ))}
    </details>
  );
}
export function References({
  doc,
  entries,
  read,
}: {
  doc: Entry;
  entries: Entry[];
  read: (n: Entry) => void;
}) {
  const groups = useMemo(() => {
    const outbound = inspect(doc.body).links;
    return [
      entries.filter((n) => outbound.has(n.id)),
      entries.filter(
        (n) =>
          n.id !== doc.id &&
          n.body.includes(doc.id) &&
          inspect(n.body).links.has(doc.id),
      ),
    ];
  }, [doc, entries]);
  return groups.map(
    (list, i) =>
      list.length > 0 && (
        <div key={i} className="related">
          <small>
            {i ? <CornerDownLeft /> : <Link2 />}
            {i ? "引用了本文" : "本文链接"} · {list.length}
          </small>
          {list.map((n) => (
            <button key={n.id} onClick={() => read(n)}>
              {n.title} <small>{n.folder}</small>
            </button>
          ))}
        </div>
      ),
  );
}
export function HistoryCompare({
  doc,
  history,
}: {
  doc: Entry;
  history: Entry[];
}) {
  const versions = [doc, ...history.filter((h) => h.id === doc.id)];
  const [from, setFrom] = useState(1),
    [to, setTo] = useState(0);
  const before = versions[from],
    after = versions[to];
  if (versions.length === 1) return <p>尚无历史版本。</p>;
  const selector = (
    value: number,
    change: (n: number) => void,
    label: string,
  ) => (
    <label>
      {label}
      <select value={value} onChange={(e) => change(Number(e.target.value))}>
        {versions.map((n, i) => (
          <option key={i} value={i}>
            {i ? "V" + (versions.length - i) : "当前"} ·{" "}
            {new Date(n.at).toLocaleString("zh-CN")}
          </option>
        ))}
      </select>
    </label>
  );
  const text = (v: Entry) =>
    [
      v.title,
      v.folder || "收件箱",
      "L" +
        (v.level ?? 0) +
        " · P" +
        (v.privacy ?? 1) +
        " · " +
        (v.tags || []).join("，"),
      v.source || "",
      v.body,
    ].join("\n");
  const changes = diffLines(text(before), text(after), { timeout: 250 });
  return (
    <div className="comparison">
      <div>
        {selector(from, setFrom, "从")}
        {selector(to, setTo, "到")}
      </div>
      <small>
        红色为移除，绿色为新增。按标题、目录、属性、来源和正文逐行比较。
      </small>
      {changes ? (
        <pre>
          {changes.map((c, i) => (
            <span className={c.added ? "add" : c.removed ? "del" : ""} key={i}>
              {c.added ? "＋ " : c.removed ? "－ " : "  "}
              {c.value.trimEnd() + "\n"}
            </span>
          ))}
        </pre>
      ) : (
        <p>差异过大，请从下方查看单独版本。</p>
      )}
      <details>
        <summary>查看原版本</summary>
        <Attributes n={before} />
        <pre>{before.body}</pre>
      </details>
      <details>
        <summary>查看目标版本</summary>
        <Attributes n={after} />
        <pre>{after.body}</pre>
      </details>
    </div>
  );
}
